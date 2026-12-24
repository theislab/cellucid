/**
 * Condition enrichment's programs (`numerics/programs/{neighborhoods,
 * nhood-counts,abundance-test,nhood-spread}.js`), held to what they stand
 * for:
 *
 * - the sampling is the placed cells of the smallest draws, as many as
 *   `⌊prop · placed⌋`, and each refined index the cell nearest numpy's
 *   median of the drawn cell's nearest others, among it, its nearest and
 *   theirs (miloR's refinement, its search two steps of the lists), worked
 *   out here by sorting;
 * - a neighbourhood's cells counted from its index's row are the cells
 *   whose own row names the index (the graph is symmetric), counted here
 *   cell by cell;
 * - the test is edgeR's TMM and quasi-likelihood test (`numerics/linear-
 *   models/edger-ql.js`, pinned to R by `numerics-edger-ql.test.mjs`) on the
 *   neighbourhoods and samples Milo keeps, and the spatial FDR the weighted
 *   Benjamini-Hochberg formula evaluated pair by pair;
 * - each cell's log fold change the mean of its neighbourhoods' in
 *   neighbourhood order, and significant where more than half of them are;
 * - a planted enrichment is recovered, and nothing is called where none is
 *   planted;
 * - the chain's bytes are the same in one thread and on gangs of 1 and 3
 *   workers over both transports, on a graph the neighbour programs made.
 *
 * The programs' bytes on their examples, on gangs, transports and engines,
 * are `tests/numerics-programs.test.mjs`' and the determinism specs'.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';

import { log2 } from '../assets/js/numerics/det-math.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { tmmNormFactors, tmmWorkLength } from '../assets/js/numerics/linear-models/edger.js';
import {
  QL_ROW, qlFits, qlMomentLength, qlPrepare, qlProfiles, qlRangeScratchLength, qlRowAt, qlStateLength, qlTest, qlTrend,
  qlWholeScratchLength
} from '../assets/js/numerics/linear-models/edger-ql.js';
import { ascendingOrderScratch } from '../assets/js/numerics/numeric-order.js';
import { ABUNDANCE_TEST } from '../assets/js/numerics/programs/abundance-test.js';
import { exampleGraph } from '../assets/js/numerics/programs/graph-input.js';
import { NEIGHBOR_EXACT } from '../assets/js/numerics/programs/neighbor-exact.js';
import { NEIGHBOR_WEIGHTS } from '../assets/js/numerics/programs/neighbor-weights.js';
import { NEIGHBORHOODS } from '../assets/js/numerics/programs/neighborhoods.js';
import { NHOOD_COUNTS } from '../assets/js/numerics/programs/nhood-counts.js';
import { NHOOD_SPREAD } from '../assets/js/numerics/programs/nhood-spread.js';
import { draw, key3, makeStream } from '../assets/js/numerics/rng.js';
import { assertSameRun } from './helpers/compare-program.mjs';
import { assertCostsRise, costOf } from './helpers/numerics-fixtures.mjs';
import { PLANTED_DESIGN, plantedDataset } from './helpers/planted-enrichment.mjs';
import { runOnGang, startNodeGang } from './helpers/node-gang.mjs';

const binary = new WebAssembly.Module(readFileSync(new URL('../assets/wasm/numerics.wasm', import.meta.url)));

/** A row's columns of a graph in rows. */
const rowOf = ({ indptr, indices }, i) => Array.from(indices.subarray(indptr[i], indptr[i + 1]));

/** numpy's median of some numbers. */
function numpyMedian(values) {
  const sorted = Float64Array.from(values).sort();
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * The neighbourhoods by their definition: sampling by sorting every placed cell's draw; refinement by sorting the
 * cells within two steps of the drawn cell's nearest by their distance from the median of its nearest, then by cell.
 */
function neighbourhoodsByDefinition({ latent, distancesIndptr, distancesIndices, distancesData }, { d, prop, seed }) {
  const n = distancesIndptr.length - 1;
  const lists = { indptr: distancesIndptr, indices: distancesIndices };
  const placed = Array.from({ length: n }, (_, cell) => Array.from(latent.subarray(cell * d, (cell + 1) * d)).every(Number.isFinite));
  const order = [];
  for (let cell = 0; cell < n; cell++) if (placed[cell]) order.push(cell);
  order.sort((x, y) => draw(key3(seed, x, 0), 0) - draw(key3(seed, y, 0), 0) || x - y);
  const drawn = order.slice(0, Math.floor(prop * order.length)).sort((x, y) => x - y);
  const refined = drawn.map(cell => {
    const nearest = rowOf(lists, cell).filter(j => j !== cell && placed[j]);
    if (nearest.length === 0) return cell;
    const median = Array.from({ length: d }, (_, t) => numpyMedian(nearest.map(j => latent[j * d + t])));
    const within = new Set([cell, ...nearest, ...nearest.flatMap(j => rowOf(lists, j).filter(i => placed[i]))]);
    const from = j => {
      let distance = 0;
      for (let t = 0; t < d; t++) distance += (latent[j * d + t] - median[t]) ** 2;
      return distance;
    };
    return [...within].map(j => [from(j), j]).sort((x, y) => x[0] - y[0] || x[1] - y[1])[0][1];
  });
  const index = [...new Set(refined)].sort((x, y) => x - y);
  const kth = index.map(cell => {
    let farthest = 0;
    for (let e = distancesIndptr[cell]; e < distancesIndptr[cell + 1]; e++) if (distancesData[e] > farthest) farthest = distancesData[e];
    return Math.fround(farthest);
  });
  return { placed: order.length, drawn, index, kth };
}

/** Each cell's neighbourhoods, ascending, read from its own row: the index it is, and the indices its row names. */
function neighbourhoodsOfCells(graph, nhoodOf) {
  const n = graph.indptr.length - 1;
  return Array.from({ length: n }, (_, cell) => [cell, ...rowOf(graph, cell)].map(j => nhoodOf[j]).filter(h => h >= 0).sort((x, y) => x - y));
}

/** Milo's own neighbours, k = 30 other cells as miloR's `buildGraph` counts them: 31 as scanpy counts them, the cell itself one. */
const MILO_NEIGHBORS = 31;

/** The neighbour lists and the graph the method makes first: exact neighbours, then UMAP's weights with its distances. */
function graphOf(latent, d, nNeighbors) {
  const lists = runInline(NEIGHBOR_EXACT, { params: { d, k: nNeighbors - 1 }, inputs: { latent }, kernels: binary }).outputs;
  const { indptr, indices, distancesIndptr, distancesIndices, distancesData } = runInline(NEIGHBOR_WEIGHTS, { params: { nNeighbors, kernel: 'umap' }, inputs: lists }).outputs;
  return { indptr, indices, distancesIndptr, distancesIndices, distancesData };
}

/** A graph's distances, the input the neighbourhoods are refined and measured by. */
const distancesOf = ({ distancesIndptr, distancesIndices, distancesData }) => ({ distancesIndptr, distancesIndices, distancesData });

/** The chain of condition enrichment over samples: each step's run, with the inputs it read. */
function enrichmentChain({ latent, graph, sampleOf, samples, d }, { prop = 0.1, seed = 0, alpha = 0.1 } = {}) {
  const design = new Float64Array(samples * 2);
  for (let s = 0; s < samples; s++) design.set([1, s % 2], s * 2);
  const steps = [];
  const neighbourhoods = { program: NEIGHBORHOODS, params: { d, prop, seed }, inputs: { latent, ...distancesOf(graph) } };
  neighbourhoods.run = runInline(NEIGHBORHOODS, neighbourhoods);
  steps.push(neighbourhoods);
  const { index, nhoods, nhoodOf, kth } = neighbourhoods.run.outputs;
  const counts = { program: NHOOD_COUNTS, params: { groups: samples }, inputs: { indptr: graph.indptr, indices: graph.indices, index, nhoods, groupOf: sampleOf } };
  counts.run = runInline(NHOOD_COUNTS, counts);
  steps.push(counts);
  const fit = { program: ABUNDANCE_TEST, params: { mode: 'test', groups: samples, columns: 2 }, inputs: { counts: counts.run.outputs.counts, nhoods, kth, totals: counts.run.outputs.totals, design } };
  fit.run = runInline(ABUNDANCE_TEST, fit);
  steps.push(fit);
  const spread = { program: NHOOD_SPREAD, params: { alpha, flag: true }, inputs: { indptr: graph.indptr, indices: graph.indices, nhoodOf, nhoods, logFC: fit.run.outputs.logFC, spatialFdr: fit.run.outputs.spatialFdr } };
  spread.run = runInline(NHOOD_SPREAD, spread);
  steps.push(spread);
  return steps;
}

/** The area under the curve of `scores` against the 0/1 `truth`, over the cells whose score is a number (ties halved). */
function aucOf(scores, truth) {
  const cells = [];
  for (let i = 0; i < scores.length; i++) if (Number.isFinite(scores[i])) cells.push(i);
  cells.sort((x, y) => scores[x] - scores[y]);
  let rankSum = 0;
  let positives = 0;
  for (let at = 0; at < cells.length;) {
    let end = at;
    while (end < cells.length && scores[cells[end]] === scores[cells[at]]) end++;
    const rank = (at + 1 + end) / 2;
    for (let k = at; k < end; k++) if (truth[cells[k]] === 1) {
      rankSum += rank;
      positives++;
    }
    at = end;
  }
  const negatives = cells.length - positives;
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}

const PLANTED = (() => {
  const { d, samples } = PLANTED_DESIGN;
  const { latent, sampleOf, truth } = plantedDataset(PLANTED_DESIGN);
  return { d, samples, latent, sampleOf, truth, n: truth.length, graph: graphOf(latent, d, MILO_NEIGHBORS) };
})();

let gang;
before(() => {
  gang = startNodeGang(3);
});
after(() => gang.close());

test('the neighbourhoods are the drawn cells refined to the cell nearest the median of their nearest, each once, with the farthest distance of its row', () => {
  for (const [seed, prop] of [[0, 0.1], [5, 0.3], [9, 1]]) {
    const inputs = { latent: PLANTED.latent, ...distancesOf(PLANTED.graph) };
    const params = { d: PLANTED.d, prop, seed };
    const { outputs, summary } = runInline(NEIGHBORHOODS, { params, inputs });
    const want = neighbourhoodsByDefinition(inputs, params);
    assert.equal(summary.sampled, want.drawn.length, `seed ${seed}: the cells drawn`);
    assert.equal(summary.sampled, Math.floor(prop * PLANTED.n));
    assert.deepEqual(Array.from(outputs.index), want.index, `seed ${seed}: the index cells`);
    assert.deepEqual(Array.from(outputs.kth), want.kth, `seed ${seed}: the kth distances`);
    assert.equal(outputs.nhoods[0], want.index.length);
    const nhoodOf = new Int32Array(PLANTED.n).fill(-1);
    want.index.forEach((cell, h) => {
      nhoodOf[cell] = h;
    });
    assert.deepEqual(outputs.nhoodOf, nhoodOf, `seed ${seed}: each cell's neighbourhood`);
    // Refinement collapses drawn cells onto shared indices: fewer neighbourhoods than draws.
    assert.ok(want.index.length < want.drawn.length);
  }
});

test('the sampling and refinement hold on cells not placed, cells at one place and cells with no edge; a sample of none and neighborhoods no cell apart lies in are refused', () => {
  for (const example of NEIGHBORHOODS.examples) {
    const inputs = example.inputs(makeStream(1));
    const { outputs } = runInline(NEIGHBORHOODS, { params: example.params, inputs });
    const want = neighbourhoodsByDefinition(inputs, example.params);
    assert.deepEqual(Array.from(outputs.index), want.index, example.name);
    assert.deepEqual(Array.from(outputs.kth), want.kth, example.name);
  }
  // The latent at one place: the median is that place, every cell within two steps is at it, the smallest is taken.
  const n = 20;
  const lists = exampleGraph(makeStream(3), { n, degree: 4 });
  const latent = new Float32Array(n * 2).fill(1.5);
  const run = (prop, distance) => runInline(NEIGHBORHOODS, { params: { d: 2, prop, seed: 0 }, inputs: {
    latent, distancesIndptr: lists.indptr, distancesIndices: lists.indices, distancesData: new Float32Array(lists.indices.length).fill(distance),
  } });
  const { outputs } = run(1, 0.25);
  const smallest = Array.from({ length: n }, (_, cell) => Math.min(cell, ...rowOf(lists, cell).flatMap(j => [j, ...rowOf(lists, j)])));
  assert.deepEqual(Array.from(outputs.index), [...new Set(smallest)].sort((x, y) => x - y));
  // No distance over 0 weighs a neighborhood, and a share too small draws none: nothing to test either way.
  assert.throws(() => run(1, 0), { code: 'no-neighborhood' });
  assert.throws(() => run(0.001, 0.25), { code: 'no-neighborhood' });
});

test('a neighbourhood\'s cells counted from its index\'s row are the cells whose row names the index, by sample', () => {
  const [, counts] = enrichmentChain(PLANTED);
  const { counts: table, size, totals } = counts.run.outputs;
  const nhoodOf = new Int32Array(PLANTED.n).fill(-1);
  const { index, nhoods } = counts.inputs;
  for (let h = 0; h < nhoods[0]; h++) nhoodOf[index[h]] = h;
  const want = new Uint32Array(nhoods[0] * PLANTED.samples);
  const wantSize = new Uint32Array(nhoods[0]);
  neighbourhoodsOfCells(PLANTED.graph, nhoodOf).forEach((list, cell) => {
    for (const h of list) {
      want[h * PLANTED.samples + PLANTED.sampleOf[cell]]++;
      wantSize[h]++;
    }
  });
  assert.deepEqual(table, want);
  assert.deepEqual(size, wantSize);
  assert.deepEqual(totals, Uint32Array.from({ length: PLANTED.samples }, (_, s) => PLANTED.sampleOf.filter(x => x === s).length));
  assert.equal(counts.run.summary.members, wantSize.reduce((sum, x) => sum + x, 0));
});

test('the test is edgeR\'s quasi-likelihood test on the neighbourhoods and samples Milo keeps, and the spatial FDR the weighted Benjamini-Hochberg formula', () => {
  for (const example of ABUNDANCE_TEST.examples.filter(({ params }) => params.mode === 'test')) {
    const { groups, columns } = example.params;
    const inputs = example.inputs(makeStream(1));
    const { outputs, summary } = runInline(ABUNDANCE_TEST, { params: example.params, inputs });
    const rows = inputs.nhoods[0];
    // Samples with a library of 0 left out, then neighbourhoods with no cell in those kept.
    const library = Array.from({ length: groups }, (_, s) => Array.from({ length: rows }, (__, h) => inputs.counts[h * groups + s]).reduce((x, y) => x + y, 0));
    const samples = library.flatMap((total, s) => (total > 0 ? [s] : []));
    const kept = Array.from({ length: rows }, (_, h) => h).filter(h => samples.some(s => inputs.counts[h * groups + s] > 0));
    assert.ok(samples.length < groups && kept.length < rows, `${example.name}: a sample and a neighbourhood are left out`);
    const values = Float64Array.from(kept.flatMap(h => samples.map(s => inputs.counts[h * groups + s])));
    // A column none of the samples kept holds says nothing of them: the fits are of the design without it.
    const held = Array.from({ length: columns }, (_, c) => c).filter(c => samples.some(s => inputs.design[s * columns + c] !== 0));
    const design = Float64Array.from(samples.flatMap(s => held.map(c => inputs.design[s * columns + c])));
    const [n, k, p] = [kept.length, samples.length, held.length];
    const { order: orderLength, keys: keysLength } = ascendingOrderScratch(n);
    const order = new Uint32Array(orderLength);
    const keys = new Uint32Array(keysLength);
    const libraries = Float64Array.from(samples, s => library[s]);
    const factors = new Float64Array(k);
    tmmNormFactors(values, n, k, libraries, factors, new Float64Array(tmmWorkLength(n, k)), order, keys);
    const state = new Float64Array(qlStateLength(n, k, p, 1));
    const whole = new Float64Array(qlWholeScratchLength(n, k, p));
    const range = new Float64Array(qlRangeScratchLength(k, p));
    const trendRows = qlPrepare(values, n, k, libraries, factors, design, p, 1, state, whole);
    qlProfiles(values, n, k, p, 1, 0, trendRows, state, range);
    qlTrend(values, n, k, p, 1, state, whole, order, keys);
    qlFits(values, n, k, p, 1, 0, n, state, range);
    qlTest(values, n, k, p, 1, state, whole, new Float64Array(qlMomentLength(n)), order, keys);
    const want = { logFC: new Float64Array(rows).fill(NaN), logCPM: new Float64Array(rows).fill(NaN), F: new Float64Array(rows).fill(NaN), pValue: new Float64Array(rows).fill(NaN) };
    kept.forEach((h, r) => {
      for (const name of Object.keys(want)) want[name][h] = state[qlRowAt(QL_ROW[name], n) + r];
    });
    for (const name of Object.keys(want)) assert.deepEqual(outputs[name], want[name], `${example.name}: ${name}`);
    // The weighted Benjamini-Hochberg adjustment, pair by pair: the p's ascending (ties by neighbourhood), each the least
    // over the p's at or after it of W·p / the weights up to it, at most 1.
    const tested = kept.filter(h => !Number.isNaN(want.pValue[h])).sort((x, y) => want.pValue[x] - want.pValue[y] || x - y);
    const weight = h => (inputs.kth[h] > 0 ? 1 / inputs.kth[h] : 0);
    const total = kept.filter(h => !Number.isNaN(want.pValue[h])).reduce((sum, h) => sum + weight(h), 0);
    const spatialFdr = new Float64Array(rows).fill(NaN);
    tested.forEach((h, i) => {
      let least = Infinity;
      for (let j = i; j < tested.length; j++) {
        let cumulative = 0;
        for (let l = 0; l <= j; l++) cumulative += weight(tested[l]);
        least = Math.min(least, cumulative > 0 ? (total * want.pValue[tested[j]]) / cumulative : Infinity);
      }
      spatialFdr[h] = Math.min(1, least);
    });
    assert.deepEqual(outputs.spatialFdr, spatialFdr, `${example.name}: the spatial FDR`);
    assert.equal(summary.tested, tested.length);
    assert.equal(summary.samples, samples.length);
    assert.equal(summary.columns, held.length);
    if (held.length < columns) assert.ok(tested.length > 0, `${example.name}: tested without the column no sample kept holds`);
  }
});

test('a sample the design leaves out, its row of NaN, weighs as a sample of no cell: the same test as with its counts gone', () => {
  const example = ABUNDANCE_TEST.examples.find(({ params }) => params.mode === 'test');
  const { groups, columns } = example.params;
  const inputs = example.inputs(makeStream(1));
  const rows = inputs.nhoods[0];
  const library = s => Array.from({ length: rows }, (_, h) => inputs.counts[h * groups + s]).reduce((x, y) => x + y, 0);
  // A sample with cells on the side that keeps three or more, so the test still runs without it.
  const left = Array.from({ length: groups }, (_, s) => s).find(s => library(s) > 0 && inputs.design[s * columns + columns - 1] === 0);
  const design = Float64Array.from(inputs.design);
  design.fill(NaN, left * columns, (left + 1) * columns);
  const counts = Uint32Array.from(inputs.counts);
  for (let h = 0; h < rows; h++) counts[h * groups + left] = 0;
  const outside = runInline(ABUNDANCE_TEST, { params: example.params, inputs: { ...inputs, design } });
  const gone = runInline(ABUNDANCE_TEST, { params: example.params, inputs: { ...inputs, counts } });
  assert.deepEqual(outside.outputs, gone.outputs);
  assert.deepEqual(outside.summary, gone.summary);
  assert.equal(outside.summary.samples, gone.summary.samples);
});

test('with no sample field, each neighbourhood\'s smoothed log-ratio of the two conditions, and no p', () => {
  const [example] = ABUNDANCE_TEST.examples.filter(({ params }) => params.mode === 'ratio');
  const inputs = example.inputs(makeStream(1));
  const { outputs } = runInline(ABUNDANCE_TEST, { params: example.params, inputs });
  const [reference, tested] = inputs.totals;
  const rows = inputs.nhoods[0];
  const want = Float64Array.from({ length: rows }, (_, h) => log2((inputs.counts[2 * h + 1] + 0.5) / (tested + 1)) - log2((inputs.counts[2 * h] + 0.5) / (reference + 1)));
  assert.deepEqual(outputs.logFC, want);
  for (let h = 0; h < rows; h++) assert.ok(Math.abs(want[h] - (Math.log2((inputs.counts[2 * h + 1] + 0.5) / (tested + 1)) - Math.log2((inputs.counts[2 * h] + 0.5) / (reference + 1)))) < 1e-14);
  for (const name of ['logCPM', 'F', 'pValue', 'spatialFdr']) assert.ok(outputs[name].every(Number.isNaN), name);
});

test('too few neighbourhoods, a side of too few samples, a coefficient the samples kept cannot tell from another column, or no neighbourhood to estimate the dispersion from, is refused by its code and facts', () => {
  const [example] = ABUNDANCE_TEST.examples;
  const refused = (inputs, params = example.params) => {
    try {
      runInline(ABUNDANCE_TEST, { params, inputs });
    } catch (error) {
      return { code: error.code, facts: { ...error.facts } };
    }
    return null;
  };
  const inputs = example.inputs(makeStream(1));
  assert.deepEqual(refused({ ...inputs, nhoods: Int32Array.of(2) }), { code: 'neighbourhoods-too-few', facts: { neighbourhoods: 2, least: 3 } });
  // Every sample of the test's side but one emptied: that side keeps one sample.
  const { groups } = example.params;
  const counts = Uint32Array.from(inputs.counts, (count, at) => (at % groups % 2 === 1 && at % groups > 1 ? 0 : count));
  assert.deepEqual(refused({ ...inputs, counts }), { code: 'samples-too-few', facts: { side: 'test', samples: 1, least: 2 } });
  const reference = Uint32Array.from(inputs.counts, (count, at) => (at % groups % 2 === 0 && at % groups > 0 ? 0 : count));
  assert.deepEqual(refused({ ...inputs, counts: reference }), { code: 'samples-too-few', facts: { side: 'reference', samples: 1, least: 2 } });
  // The covariate is the condition but for the sample with no cell: what tells them apart is left out with it.
  const { columns } = example.params;
  const design = Float64Array.from(inputs.design, (value, at) => (at % columns === 1 ? Number(Math.floor(at / columns) === groups - 1) || inputs.design[at + 1] : value));
  assert.deepEqual(refused({ ...inputs, design }), { code: 'coefficient-not-estimable', facts: {} });
  // No neighbourhood holds the five cells the dispersion trend is estimated from: refused by the trend's code.
  const sparse = Uint32Array.from(inputs.counts, count => Math.min(count, 1));
  for (let h = 0; h < inputs.counts.length / groups; h++) {
    let cells = 0;
    for (let s = 0; s < groups; s++) {
      if (cells >= 4) sparse[h * groups + s] = 0;
      cells += sparse[h * groups + s];
    }
  }
  assert.deepEqual(refused({ ...inputs, counts: sparse }), { code: 'dispersion-no-rows', facts: { least: 5 } });
  // The ratio needs no samples, but three neighbourhoods.
  const [ratio] = ABUNDANCE_TEST.examples.filter(({ params }) => params.mode === 'ratio');
  assert.deepEqual(refused({ ...ratio.inputs(makeStream(1)), nhoods: Int32Array.of(0) }, ratio.params), { code: 'neighbourhoods-too-few', facts: { neighbourhoods: 0, least: 3 } });
});

test('each cell takes the mean log fold change of its neighbourhoods in their order, and is significant where more than half are', () => {
  for (const example of NHOOD_SPREAD.examples) {
    const inputs = example.inputs(makeStream(1));
    const { alpha, flag } = example.params;
    const { outputs, summary } = runInline(NHOOD_SPREAD, { params: example.params, inputs });
    const lists = neighbourhoodsOfCells(inputs, inputs.nhoodOf);
    const logfc = new Float32Array(lists.length);
    const significant = new Uint8Array(lists.length);
    const mask = new Uint8Array(lists.length);
    lists.forEach((list, cell) => {
      const counted = list.filter(h => !Number.isNaN(inputs.logFC[h]));
      let sum = 0;
      for (const h of counted) sum += inputs.logFC[h];
      logfc[cell] = counted.length > 0 ? sum / counted.length : NaN;
      significant[cell] = counted.length > 0 && 2 * counted.filter(h => inputs.spatialFdr[h] < alpha).length > counted.length ? 1 : 0;
      mask[cell] = counted.length > 0 ? 0 : 1;
    });
    assert.deepEqual(outputs.logfc, logfc, example.name);
    assert.equal(summary.counted, mask.length - mask.reduce((x, y) => x + y, 0));
    if (!flag) {
      assert.equal(outputs.significant.length, 0);
      continue;
    }
    assert.deepEqual(outputs.significant, significant, example.name);
    assert.deepEqual(outputs.significantMask, mask, example.name);
    assert.equal(summary.significant, significant.reduce((x, y) => x + y, 0));
  }
});

/**
 * What miloR recovers of the planted enrichment, the least over five of its own refined samplings (its documented
 * workflow on the same cells, its graph at k = 30, run by `scripts/generate-milo-reference.R`): the area under the
 * curve of the cells' log fold change, and the share of the cells it calls that are planted and of the planted that it
 * calls, each cell spread as `nhood-spread` spreads.
 */
const MILO_LEAST = (() => {
  const { recovery } = JSON.parse(readFileSync(new URL('./fixtures/compute/milo-reference/reference.json', import.meta.url), 'utf8')).planted_programs;
  return Object.freeze(Object.fromEntries(['auc', 'precision', 'recall'].map(measure => [measure, Math.min(...recovery[measure])])));
})();

/** The median of five numbers. */
const medianOfFive = values => [...values].sort((x, y) => x - y)[2];

test('a planted enrichment is recovered at least as well as miloR recovers it, and none is called where none is planted', () => {
  // Five samplings, as miloR's five: the median of each measure is at least the least of miloR's.
  const measures = [0, 1, 2, 3, 4].map(seed => {
    const [neighbourhoods, , fit, spread] = enrichmentChain(PLANTED, { seed });
    const { logfc, significant } = spread.run.outputs;
    assert.ok(spread.run.summary.counted > 0.95 * PLANTED.n, 'nearly every cell lies in a neighbourhood');
    assert.ok(neighbourhoods.run.summary.nhoods > 100 && fit.run.summary.tested === fit.run.summary.kept);
    let calledPlanted = 0;
    let called = 0;
    for (let cell = 0; cell < PLANTED.n; cell++) {
      if (significant[cell] !== 1) continue;
      called++;
      calledPlanted += PLANTED.truth[cell];
    }
    return { auc: aucOf(logfc, PLANTED.truth), precision: calledPlanted / called, recall: calledPlanted / PLANTED.truth.reduce((x, y) => x + y, 0) };
  });
  for (const measure of ['auc', 'precision', 'recall']) {
    const median = medianOfFive(measures.map(m => m[measure]));
    assert.ok(median >= MILO_LEAST[measure], `the median ${measure} of five samplings is ${median}, under miloR's least, ${MILO_LEAST[measure]}`);
  }
  // Without the planted share: the same clusters and samples, nothing called.
  const { latent, sampleOf } = plantedDataset({ ...PLANTED_DESIGN, planted: 1 });
  const { summary } = enrichmentChain({ ...PLANTED, latent, sampleOf, graph: graphOf(latent, PLANTED.d, MILO_NEIGHBORS) }).at(-1).run;
  assert.equal(summary.nhoodsUp + summary.nhoodsDown, 0, 'no neighbourhood is called where none is planted');
  assert.equal(summary.significant, 0);
});

test('the chain over a graph the neighbour programs made gives the same bytes in one thread and on gangs over both transports', async () => {
  for (const step of enrichmentChain(PLANTED, { prop: 0.2, seed: 3 })) {
    for (const [members, transport] of [[1, 'shared'], [3, 'shared'], [1, 'handed'], [3, 'handed']]) {
      assertSameRun(step.run, await runOnGang(gang, step.program, { params: step.params, inputs: step.inputs, members, transport }), `${step.program.id}, ${members} workers ${transport}`);
    }
  }
});

test('a smaller scope never costs more: each program\'s work and bytes rise with the cells', () => {
  const sizes = [1000, 10_000, 100_000, 560_000];
  assertCostsRise(sizes.map(n => costOf(NEIGHBORHOODS, { d: 30, prop: 0.1, seed: 0 }, {
    latent: 30 * n, indptr: n + 1, indices: 40 * n, distancesIndptr: n + 1, distancesIndices: 29 * n, distancesData: 29 * n,
  })), 'neighborhoods');
  assertCostsRise(sizes.map(n => costOf(NHOOD_COUNTS, { groups: 25 }, { indptr: n + 1, indices: 40 * n, index: n / 10, nhoods: 1, groupOf: n })), 'nhood-counts');
  assertCostsRise(sizes.map(n => costOf(ABUNDANCE_TEST, { mode: 'test', groups: 25, columns: 2 }, {
    counts: 25 * (n / 10), nhoods: 1, kth: n / 10, totals: 25, design: 50,
  })), 'abundance-test');
  // By its design's columns too, on the same samples: a condition alone, a covariate beside it, a column a donor.
  assertCostsRise([[24, 2], [24, 3], [24, 13]].map(([groups, columns]) => costOf(ABUNDANCE_TEST, { mode: 'test', groups, columns }, {
    counts: groups * 50_000, nhoods: 1, kth: 50_000, totals: groups, design: groups * columns,
  })), 'abundance-test by columns');
  assertCostsRise(sizes.map(n => costOf(NHOOD_SPREAD, { alpha: 0.1, flag: true }, {
    indptr: n + 1, indices: 40 * n, nhoodOf: n, nhoods: 1, logFC: n / 10, spatialFdr: n / 10,
  })), 'nhood-spread');
});

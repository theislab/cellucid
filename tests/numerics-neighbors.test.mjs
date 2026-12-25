/**
 * The neighbour programs (`assets/js/numerics/programs/neighbor-search.js`,
 * `neighbor-exact.js`) and their WebAssembly kernels
 * (`scripts/wasm-numerics/neighbors.c`, built to `assets/wasm/numerics.wasm`
 * and `numerics64.wasm`).
 *
 * That a run gives the same bytes in one thread, on gangs over both
 * transports and from the kernels' JavaScript twin is
 * `tests/numerics-programs.test.mjs`. This file holds what the bytes are:
 *
 * - the exact search equals a brute-force search written here, value for
 *   value and bit for bit (ties to the smaller cell, rows that are not
 *   finite left out, fewer cells than neighbours);
 * - the search in several sets (`set-search.js`) compared whole is that
 *   search in each; cut into partitions, every row is one the exact search
 *   could have made of the set, and the recall it reports is its own; a query
 *   equal to a row of a set finds it first, at no distance; queries that lie
 *   apart from the set reach the recall bar as those among it do; it gives
 *   the same bytes in one thread and on eight members over both transports,
 *   and compares whole where it says it does, and where its partitions would
 *   take as long; what it states as its most a run stays within;
 * - every row of the approximate search is a row the exact search could have
 *   made of its cells, its recall meets the bar the defaults are held to, and
 *   the recall and the distance ratio it reports are its own;
 * - the modules are what the pinned zig builds from the sources, import one
 *   shared memory, and export what the twin does; the build refuses a kernel
 *   with a stack or static data;
 * - the rule that sets a run's parameters never asks more of a smaller
 *   latent than of a larger one.
 */
// A case runs the build's check as a child process.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { NEIGHBOR_EXACT, exampleLatent } from '../assets/js/numerics/programs/neighbor-exact.js';
import {
  EXACT_BELOW_CELLS, NEIGHBOR_SEARCH, RECALL_SAMPLE, neighborProgramFor, neighborSearchParams,
} from '../assets/js/numerics/programs/neighbor-search.js';
import { SET_SEARCH, exampleQueries, searchesWhole } from '../assets/js/numerics/programs/set-search.js';
import { shapeOf, workAtMost, workOf } from '../assets/js/numerics/program.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { twin } from './helpers/numerics-twin.mjs';
import { numericsWasm, numericsWasm64 } from '../assets/workers/scripts.js';
import { WORKER_ASSETS } from '../scripts/build-worker-bundles.mjs';
import { MODULES, sectionsOf, shippedModule } from '../scripts/build-wasm-numerics.mjs';
import { zigIsCached } from '../scripts/lib/wasm-toolchain.mjs';
import { runOnGang, startNodeGang } from './helpers/node-gang.mjs';
import { runChild } from './helpers/sync-child.mjs';
import { WARM_UP_FAILED } from './browser/helpers/what-pages-said.mjs';
import { RECALL_BAR } from '../assets/js/numerics/facts/neighbor-search.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const [bytes32, bytes64] = MODULES.map(({ path: file }) => readFileSync(path.join(ROOT, file)));
const binary = new WebAssembly.Module(bytes32);
const { fround } = Math;

/** The squared distance of rows `i` and `j` as the kernels sum it: four lanes, then the tail. */
function squaredDistance(latent, d, i, j) {
  const lanes = [0, 0, 0, 0];
  let t = 0;
  for (; t + 4 <= d; t += 4) {
    for (let lane = 0; lane < 4; lane++) {
      const difference = fround(latent[i * d + t + lane] - latent[j * d + t + lane]);
      lanes[lane] = fround(lanes[lane] + fround(difference * difference));
    }
  }
  let sum = fround(fround(fround(lanes[0] + lanes[1]) + lanes[2]) + lanes[3]);
  for (; t < d; t++) {
    const difference = fround(latent[i * d + t] - latent[j * d + t]);
    sum = fround(sum + fround(difference * difference));
  }
  return sum;
}

const isCell = (latent, d, i) => latent.subarray(i * d, (i + 1) * d).every(Number.isFinite);

/** Every cell's k nearest other cells by comparing all pairs: nearest first, equal distances by the smaller cell. */
function bruteForce(latent, d, k) {
  const n = latent.length / d;
  const indices = new Int32Array(n * k).fill(-1);
  const distances = new Float32Array(n * k).fill(Infinity);
  for (let i = 0; i < n; i++) {
    if (!isCell(latent, d, i)) continue;
    const others = [];
    for (let j = 0; j < n; j++) {
      if (j !== i && isCell(latent, d, j)) others.push([squaredDistance(latent, d, i, j), j]);
    }
    others.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
    others.slice(0, k).forEach(([distance, j], at) => {
      indices[i * k + at] = j;
      distances[i * k + at] = distance;
    });
  }
  return { indices, distances };
}

/** The share of each cell's true neighbours its row holds, for the cells that have any. */
function recallsOf(found, truth, k) {
  const recalls = [];
  for (let row = 0; row < truth.length; row += k) {
    const wanted = truth.subarray(row, row + k).filter(j => j >= 0);
    if (wanted.length === 0) continue;
    const held = found.subarray(row, row + k);
    recalls.push(wanted.filter(j => held.includes(j)).length / wanted.length);
  }
  return recalls.sort((left, right) => left - right);
}

/**
 * For each cell with neighbours at a distance: the sum of its found distances
 * over the sum of its true ones, over the entries both rows hold.
 */
function distanceRatiosOf(found, truth, k) {
  const ratios = [];
  for (let row = 0; row < truth.indices.length; row += k) {
    let foundSum = 0;
    let trueSum = 0;
    for (let at = row; at < row + k; at++) {
      if (truth.indices[at] < 0 || found.knnIndices[at] < 0) continue;
      foundSum += Math.sqrt(found.knnDistances[at]);
      trueSum += Math.sqrt(truth.distances[at]);
    }
    if (trueSum > 0) ratios.push(foundSum / trueSum);
  }
  return ratios;
}

const meanOf = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const firstPercentileOf = sorted => sorted[Math.floor(sorted.length / 100)];

test('the exact search is a brute-force search: nearest first, ties to the smaller cell, rows that are not finite left out', () => {
  for (const example of NEIGHBOR_EXACT.examples) {
    const inputs = example.inputs(makeStream(1));
    const { d, k } = example.params;
    const truth = bruteForce(inputs.latent, d, k);
    const { outputs, summary } = runInline(NEIGHBOR_EXACT, { params: example.params, inputs, kernels: binary });
    assert.deepEqual(outputs.knnIndices, truth.indices, example.name);
    assert.deepEqual(outputs.knnDistances, truth.distances, example.name);
    const cells = inputs.latent.length / d - summary.nonFinite;
    assert.equal(summary.cells, Array.from({ length: inputs.latent.length / d }, (_, i) => isCell(inputs.latent, d, i)).filter(Boolean).length, example.name);
    assert.equal(cells, summary.cells, example.name);
  }
});

/** Every query's k nearest rows of each set, by comparing all pairs, as `SET_SEARCH` lays them out; and each set's rows. */
function bruteForceOfSets({ latent, order }, { d, width = d, k, sizes, queries = 0 }) {
  const n = latent.length / width;
  const rows = order.length > 0 ? order : Int32Array.from({ length: n }, (_, at) => at);
  const compared = Float32Array.from({ length: n * d }, (_, at) => latent[Math.floor(at / d) * width + (at % d)]);
  let at = 0;
  const sets = sizes.map(size => rows.slice(at, at += size));
  const asked = queries > 0 ? rows.slice(at) : rows.slice().sort((left, right) => left - right);
  const indices = new Int32Array(asked.length * sizes.length * k).fill(-1);
  const distances = new Float32Array(indices.length).fill(Infinity);
  const finite = Array.from({ length: n }, (_, row) => isCell(compared, d, row));
  asked.forEach((query, row) => {
    if (!finite[query]) return;
    sets.forEach((set, s) => {
      // The k nearest seen, in order: a nearer row moves the farther ones along.
      const first = (row * sizes.length + s) * k;
      for (const j of set) {
        // A row asked after the sets is a query of its own: it finds itself where a set holds it.
        if ((j === query && queries === 0) || !finite[j]) continue;
        const distance = squaredDistance(compared, d, query, j);
        let e = first + k;
        while (e > first && (distance < distances[e - 1] || (distance === distances[e - 1] && j < indices[e - 1]))) e--;
        if (e === first + k) continue;
        distances.copyWithin(e + 1, e, first + k - 1);
        indices.copyWithin(e + 1, e, first + k - 1);
        distances[e] = distance;
        indices[e] = j;
      }
    });
  });
  return { compared, asked, sets, indices, distances };
}

test('the search in several sets compared whole is the exact search in each; cut into partitions, its rows hold true distances of the set, nearest first, and the recall it reports is its own', () => {
  let cut = 0;
  for (const example of SET_SEARCH.examples) {
    const inputs = example.inputs(makeStream(1));
    const { d, k, sizes } = example.params;
    const truth = bruteForceOfSets(inputs, example.params);
    const whole = runInline(SET_SEARCH, { params: { ...example.params, partitionsFrom: 2 ** 40 }, inputs, kernels: binary });
    assert.deepEqual(whole.outputs.knnIndices, truth.indices, example.name);
    assert.deepEqual(whole.outputs.knnDistances, truth.distances, example.name);
    assert.equal(whole.summary.recallSampled, 0, example.name);

    const { outputs: { knnIndices, knnDistances }, summary } = runInline(SET_SEARCH, { params: example.params, inputs, kernels: binary });
    if (summary.looked === 0) continue;
    cut++;
    const shares = [];
    truth.asked.forEach((query, row) => {
      let [wanted, held] = [0, 0];
      sizes.forEach((_, s) => {
        const at = (row * sizes.length + s) * k;
        const farthest = truth.distances.subarray(at, at + k).filter(Number.isFinite).at(-1);
        for (let e = at; e < at + k; e++) {
          if (Number.isFinite(truth.distances[e])) wanted++;
          if (knnIndices[e] < 0) continue;
          assert.ok(knnIndices[e] !== query && truth.sets[s].includes(knnIndices[e]), `${example.name}: a row of set ${s}`);
          assert.equal(knnDistances[e], squaredDistance(truth.compared, d, query, knnIndices[e]), example.name);
          if (e > at) assert.ok(knnDistances[e] > knnDistances[e - 1] || (knnDistances[e] === knnDistances[e - 1] && knnIndices[e] > knnIndices[e - 1]), example.name);
          if (knnDistances[e] <= farthest) held++;
        }
      });
      if (wanted > 0) shares.push(held / wanted);
    });
    assert.ok(meanOf(shares) >= RECALL_BAR.mean, `${example.name}: recall ${meanOf(shares)}`);
    // Where the sample is every query, what it measured is what the run found.
    if (summary.recallSampled === shares.length) assert.ok(Math.abs(summary.recallMean - meanOf(shares)) < 1e-12, `${example.name}: ${summary.recallMean} reported, ${meanOf(shares)} found`);
    else assert.ok(Math.abs(summary.recallMean - meanOf(shares)) < 0.01, `${example.name}: ${summary.recallMean} reported, ${meanOf(shares)} found`);
  }
  assert.ok(cut >= 2, 'examples of every kind of search are cut');
});

test('a query equal to a row of a set finds it first, at no distance, compared whole and in partitions', () => {
  const [rows, queries, d, k] = [900, 700, 13, 6];
  const latent = exampleQueries(makeStream(1), rows, queries, d);
  for (const [partitionsFrom, whole] of [[2 ** 40, true], [100, false]]) {
    const { outputs, summary } = runInline(SET_SEARCH, { params: { d, k, sizes: [rows], queries, partitionsFrom, sample: 60 }, inputs: { latent, order: new Int32Array(0) }, kernels: binary });
    assert.equal(summary.looked === 0, whole);
    // Every fifth query of the example is a copy of a finite row.
    for (let q = 0; q < queries; q += 5) {
      const found = outputs.knnIndices[q * k];
      assert.deepEqual(latent.slice(found * d, (found + 1) * d), latent.slice((rows + q) * d, (rows + q + 1) * d), `query ${q}, ${whole ? 'whole' : 'in partitions'}`);
      assert.equal(outputs.knnDistances[q * k], 0);
    }
  }
});

test('a row of the approximate search holds true distances of other cells, nearest first, and the recall and distance ratio it reports are its own', () => {
  for (const example of NEIGHBOR_SEARCH.examples) {
    const inputs = example.inputs(makeStream(1));
    const { d, k } = example.params;
    const { latent } = inputs;
    const n = latent.length / d;
    const { outputs, summary } = runInline(NEIGHBOR_SEARCH, { params: example.params, inputs, kernels: binary });
    const cells = Array.from({ length: n }, (_, i) => isCell(latent, d, i));
    assert.equal(summary.cells, cells.filter(Boolean).length, example.name);
    assert.equal(summary.nonFinite, n - summary.cells, example.name);
    for (let i = 0; i < n; i++) {
      const row = [...outputs.knnIndices.subarray(i * k, (i + 1) * k)];
      const held = row.filter(j => j >= 0);
      const where = `${example.name}, cell ${i}`;
      assert.deepEqual(row.slice(held.length), new Array(k - held.length).fill(-1), `${where}: the empty entries are the last`);
      assert.ok(held.length <= (cells[i] ? Math.min(k, summary.cells - 1) : 0), `${where}: no more neighbours than there are cells to have`);
      assert.equal(new Set(held).size, held.length, `${where}: no cell twice`);
      assert.ok(held.every(j => j !== i && cells[j]), `${where}: other cells only`);
      row.forEach((j, at) => {
        const distance = outputs.knnDistances[i * k + at];
        assert.equal(distance, j < 0 ? Infinity : squaredDistance(latent, d, i, j), `${where}: the distance of entry ${at}`);
        if (at === 0 || j < 0) return;
        const before = outputs.knnDistances[i * k + at - 1];
        assert.ok(before < distance || (before === distance && row[at - 1] < j), `${where}: entry ${at} follows entry ${at - 1}`);
      });
    }
    // The sample is every cell when there are no more than it takes.
    assert.ok(n <= RECALL_SAMPLE);
    const truth = bruteForce(latent, d, k);
    const recalls = recallsOf(outputs.knnIndices, truth.indices, k);
    assert.equal(summary.recallSampled, recalls.length, example.name);
    if (recalls.length === 0) continue;
    assert.ok(Math.abs(summary.recallMean - meanOf(recalls)) < 1e-12, `${example.name}: the mean recall`);
    assert.equal(summary.recallP1, firstPercentileOf(recalls), `${example.name}: the 1st percentile of recall`);
    const ratios = distanceRatiosOf(outputs, truth, k);
    assert.ok(ratios.every(ratio => ratio >= 1), `${example.name}: no found row is nearer than the truth`);
    assert.ok(Math.abs(summary.distanceRatioMean - (ratios.length > 0 ? meanOf(ratios) : 1)) < 1e-12, `${example.name}: the mean distance ratio`);
    assert.equal(summary.distanceRatioMost, Math.max(1, ...ratios), `${example.name}: the largest distance ratio`);
  }
});

test('the search in a set cut into partitions gives the same bytes in one thread and on eight members over both transports', async t => {
  const gang = startNodeGang(8);
  t.after(() => gang.close());
  // Enough rows and queries for many units of every phase.
  const [rows, queries, d] = [7000, 6000, 24];
  const inputs = () => ({ latent: exampleQueries(makeStream(5), rows, queries, d), order: new Int32Array(0) });
  const params = { d, k: 15, sizes: [rows], queries };
  const inline = runInline(SET_SEARCH, { params, inputs: inputs(), kernels: binary });
  assert.ok(inline.summary.looked > 0, 'the set is cut');
  for (const transport of ['shared', 'handed']) {
    const run = await runOnGang(gang, SET_SEARCH, { params, inputs: inputs(), members: 8, transport, module: binary });
    assert.deepEqual(run.outputs.knnIndices, inline.outputs.knnIndices, transport);
    assert.deepEqual(run.outputs.knnDistances, inline.outputs.knnDistances, transport);
    assert.deepEqual(run.summary, inline.summary, transport);
  }
});

test('the parameters the rule gives reach the recall bar on clustered cells of 24 and 50 dimensions', () => {
  // t-SNE's 90 neighbours among them, where a round joins fewer columns than it searches.
  for (const [d, k] of [[24, 15], [50, 15], [24, 30], [24, 60], [24, 90], [50, 90]]) {
    // The smallest latent the approximate search is given.
    const cells = EXACT_BELOW_CELLS;
    const latent = exampleLatent(makeStream(d + k), cells, d);
    const params = { ...neighborSearchParams({ cells, dimensions: d, k }), seed: 11 };
    const { outputs, summary } = runInline(NEIGHBOR_SEARCH, { params, inputs: { latent }, kernels: binary });
    const recalls = recallsOf(outputs.knnIndices, runInline(NEIGHBOR_EXACT, { params: { d, k }, inputs: { latent }, kernels: binary }).outputs.knnIndices, k);
    const what = `${d} dimensions, k = ${k}`;
    assert.ok(meanOf(recalls) >= RECALL_BAR.mean, `${what}: mean recall ${meanOf(recalls)}`);
    assert.ok(firstPercentileOf(recalls) >= RECALL_BAR.firstPercentile, `${what}: 1st percentile of recall ${firstPercentileOf(recalls)}`);
    assert.ok(summary.recallMean >= RECALL_BAR.mean && summary.recallP1 >= RECALL_BAR.firstPercentile, `${what}: the reported recall`);
  }
});

test('queries that lie apart from a set, as another donor\'s cells do, reach the recall bar as those among its rows do', () => {
  const [rows, queries] = [6000, 6000];
  for (const [d, k, apart] of [[24, 15, 0], [24, 15, 3], [50, 5, 3], [50, 15, 3], [50, 30, 3], [50, 15, 8]]) {
    const rng = makeStream(d + k);
    const latent = exampleQueries(rng, rows, queries, d);
    // Every query moved the same way: by `apart` in each dimension, up or down.
    const way = Array.from({ length: d }, () => (rng.unit() < 0.5 ? -apart : apart));
    for (let q = rows; q < rows + queries; q++) for (let t = 0; t < d; t++) latent[q * d + t] += way[t];
    const run = params => runInline(SET_SEARCH, { params: { d, k, sizes: [rows], queries, ...params }, inputs: { latent, order: new Int32Array(0) }, kernels: binary });
    const { outputs, summary } = run({});
    const recalls = recallsOf(outputs.knnIndices, run({ partitionsFrom: 2 ** 40 }).outputs.knnIndices, k);
    const what = `${d} dimensions, k = ${k}, ${apart} apart`;
    assert.ok(summary.looked > 0, `${what}: the set is cut`);
    assert.ok(meanOf(recalls) >= RECALL_BAR.mean, `${what}: mean recall ${meanOf(recalls)}`);
    assert.ok(firstPercentileOf(recalls) >= RECALL_BAR.firstPercentile, `${what}: 1st percentile of recall ${firstPercentileOf(recalls)}`);
    assert.ok(summary.recallMean >= RECALL_BAR.mean && summary.recallP1 >= RECALL_BAR.firstPercentile, `${what}: the reported recall`);
  }
});

test('a set whose partitions would take as long as all of its rows is compared whole; the most a search of queries states, a run stays within, and is then stated at what it did', () => {
  const searched = (params, latent) => {
    const { outputs, summary } = runInline(SET_SEARCH, { params, inputs: { latent, order: new Int32Array(0) }, kernels: binary });
    const S = shapeOf(SET_SEARCH, params, { latent: latent.length, order: 0 });
    const counts = done => Object.fromEntries(workOf(SET_SEARCH, S, params, done).map(({ phase, count }) => [phase, count]));
    const expected = Object.fromEntries(workOf(SET_SEARCH, S, params).filter(each => each.expected !== undefined).map(each => [each.phase, each.expected]));
    return { outputs, summary, most: counts(), did: counts(summary), expected, atMost: workAtMost(SET_SEARCH, S, params) };
  };
  const [rows, queries, d, k] = [5000, 6000, 50, 15];
  const params = { d, k, sizes: [rows], queries };
  // Rows that lie everywhere have no near partitions; rows in groups do.
  const everywhere = Float32Array.from({ length: (rows + queries) * d }, (rng => () => rng.unit())(makeStream(3)));
  const far = searched(params, everywhere);
  assert.ok(far.summary.recallSampled > 0 && far.summary.lookedUp > 0, 'the set was cut, and a sample looked up');
  assert.deepEqual([far.summary.looked, far.summary.whole, far.summary.recallMean], [0, rows * queries, 1]);
  const whole = searched({ ...params, partitionsFrom: 2 ** 40 }, everywhere);
  assert.deepEqual(far.outputs, whole.outputs);
  const near = searched(params, exampleLatent(makeStream(4), rows + queries, d));
  assert.ok(near.summary.looked > 0 && near.summary.whole === 0, 'rows in groups are looked for in partitions');
  for (const [what, { most, did, atMost }] of Object.entries({ far, near })) {
    assert.equal(atMost, true, what);
    for (const phase of Object.keys(most)) assert.ok(did[phase] <= most[phase], `${what}: ${phase} did ${did[phase]}, stated ${most[phase]}`);
  }
  assert.ok(near.did.search < near.most.search, 'what a run did is stated, not the most');
  // Beside the most, what most searches look at: the partitions expected of a set's own rows, however far these lie.
  const own = { d, k, sizes: [rows, 9000] };
  const ownSearch = workOf(SET_SEARCH, shapeOf(SET_SEARCH, own, { latent: 14_000 * d, order: 0 }), own).find(({ phase }) => phase === 'search');
  assert.equal(ownSearch.expected, undefined, 'a search of a set\'s own rows states what it expects, and no more');
  assert.deepEqual(Object.keys(near.expected), ['lookup', 'search']);
  for (const phase of ['lookup', 'search']) assert.ok(near.expected[phase] > 0 && near.expected[phase] < near.most[phase], `${phase}: ${near.expected[phase]} of ${near.most[phase]}`);
  assert.deepEqual([far.expected, whole.expected], [near.expected, {}]);
  // Compared whole from the start, or every row of the sets a query, it states what it does or expects.
  assert.equal(whole.atMost, false);
  assert.equal(workAtMost(SET_SEARCH, shapeOf(SET_SEARCH, { d, k, sizes: [rows, 9000] }, { latent: 14_000 * d, order: 0 }), { d, k, sizes: [rows, 9000] }), false);
});

test('the page finds each module at the version of its bytes', () => {
  for (const [bytes, { path: file }, url, name] of [[bytes32, MODULES[0], numericsWasm(), 'numericsWasm'], [bytes64, MODULES[1], numericsWasm64(), 'numericsWasm64']]) {
    assert.deepEqual(WORKER_ASSETS.filter(asset => asset.name === name).map(asset => asset.path), [file]);
    assert.equal(fileURLToPath(url), path.join(ROOT, ...file.split('/')));
    assert.equal(url.search, `?v=${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}`);
  }
});

test('each module imports one shared memory and exports the kernels the twin has', () => {
  const twinNames = Object.keys(twin(new ArrayBuffer(65536))).sort();
  for (const [bytes, { path: file }] of [[bytes32, MODULES[0]], [bytes64, MODULES[1]]]) {
    const module = new WebAssembly.Module(bytes);
    assert.deepEqual(WebAssembly.Module.imports(module), [{ module: 'env', name: 'memory', kind: 'memory' }], file);
    assert.deepEqual(WebAssembly.Module.exports(module).map(({ name }) => name).sort(), twinNames, file);
    assert.ok(WebAssembly.Module.exports(module).every(({ kind }) => kind === 'function'), `${file}: no memory, table or global of its own`);
  }
});

/**
 * Kernels a warmed module may still run unoptimised: their time is not in a
 * loop of their own. `tree_child_key` has no loop; `tree_identity` stores a
 * number a cell; `tree_split` and `tree_build` spend theirs in the module's
 * own function that splits a node, which the warm-up runs in both. And
 * `shuffle_pass`, RNA velocity's three (`velocity_…`) and the factorization's
 * (`nmf_…`) are not warmed: a run calls them once a shuffle, once or a few
 * times a cell, or once a few dozen cells and a run of genes, hundreds of
 * times and more, so the run itself has them optimised after its first calls.
 * Nor are those of `tiles.c`, which run on a memory of the worker's own: a
 * unit calls them for every gene of a tile.
 */
const WARMED_UNSEEN = Object.freeze([
  'tree_child_key', 'tree_identity', 'tree_split', 'tree_build', 'shuffle_pass', 'velocity_moments', 'velocity_cosine', 'velocity_dot', 'nmf_cells', 'nmf_genes', 'nmf_pairs', 'nmf_pairs_of', 'nmf_add',
  'tile_gene', 'list_scatter', 'list_gather',
]);

test('the member\'s warm-up leaves V8 with every kernel optimised whose time is in its loops, in both builds', () => {
  // A child of its own: V8 says whether a function is optimised only to a process run with its natives.
  const script = `
    import { readFileSync } from 'node:fs';
    import { WARM_BYTES } from ${JSON.stringify(new URL('../assets/js/numerics/engine/layout.js', import.meta.url).href)};
    import { warmKernels } from ${JSON.stringify(new URL('../assets/js/numerics/engine/member.js', import.meta.url).href)};
    import { makeMemory, wideMemoryAvailable } from ${JSON.stringify(new URL('../assets/js/utils/large-arrays.js', import.meta.url).href)};
    const unseen = ${JSON.stringify(WARMED_UNSEEN)};
    const left = {};
    for (const [file, wide] of ${JSON.stringify(MODULES.map(({ path: file, memory64 }) => [path.join(ROOT, file), memory64]))}) {
      if (wide && !wideMemoryAvailable()) continue;
      const module = new WebAssembly.Module(readFileSync(file));
      warmKernels(module, { memory: makeMemory(1 + WARM_BYTES / 65536, { shared: true, wide }), wide }, 65536);
      // Another instance: what one instance of a module has optimised, every instance runs.
      const kernels = new WebAssembly.Instance(module, { env: { memory: makeMemory(1, { shared: true, wide }) } }).exports;
      const names = Object.keys(kernels).filter(name => !name.startsWith('warm_') && !unseen.includes(name));
      // V8 optimises on threads of its own: the optimised code comes in a few milliseconds.
      for (let waited = 0; waited < 5000 && names.some(name => !%IsTurboFanFunction(kernels[name])); waited += 10) await new Promise(done => setTimeout(done, 10));
      left[file] = names.filter(name => !%IsTurboFanFunction(kernels[name]));
    }
    console.log(JSON.stringify(left));
  `;
  const run = runChild(process.execPath, ['--allow-natives-syntax', '--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const left = JSON.parse(run.stdout);
  assert.ok(Object.keys(left).length > 0, 'no build was warmed');
  for (const [file, names] of Object.entries(left)) assert.deepEqual(names, [], `${file}: left unoptimised`);
});

/** The whole numbers a section's body spells from its byte `at` on, one a call; `skip` passes bytes over. */
function numbersOf(body, at = 0) {
  return {
    get at() { return at; },
    skip(bytes) { at += bytes; },
    next() {
      for (let value = 0, shift = 0; ; shift += 7) {
        const byte = body[at++];
        value |= (byte & 0x7f) << shift;
        if (byte < 0x80) return value;
      }
    },
  };
}

/** The kernels' module `bytes` with the body of its export `name` one instruction that traps: a warm-up an engine stops. */
function trappingIn(bytes, name) {
  const trapping = Uint8Array.from(bytes);
  const section = id => sectionsOf(trapping).find(each => each.id === id).body;
  const exported = numbersOf(section(7));
  let called = null;
  for (let left = exported.next(); left > 0; left--) {
    const length = exported.next();
    const spelled = Buffer.from(section(7).subarray(exported.at, exported.at + length)).toString();
    exported.skip(length + 1);
    // The module imports no function: an export's index is its body's place.
    const index = exported.next();
    if (spelled === name) called = index;
  }
  assert.notEqual(called, null, name);
  const code = section(10);
  const bodies = numbersOf(code);
  bodies.next();
  for (let before = 0; before < called; before++) bodies.skip(bodies.next());
  const size = bodies.next();
  // No locals, `unreachable`, then nothing done up to the body's end.
  code.fill(0x01, bodies.at, bodies.at + size - 1).set([0x00, 0x00], bodies.at);
  return trapping;
}

test('a warm-up the engine stops ends no run: the gang gives the same result, and the console says so once a worker', () => {
  // A child of its own: what its threads say on the console is read whole.
  const script = `
    import assert from 'node:assert/strict';
    import { SHORTEST_PATHS } from ${JSON.stringify(new URL('../assets/js/numerics/programs/shortest-paths.js', import.meta.url).href)};
    import { makeStream } from ${JSON.stringify(new URL('../assets/js/numerics/rng.js', import.meta.url).href)};
    import { runOnGang, startNodeGang } from ${JSON.stringify(new URL('./helpers/node-gang.mjs', import.meta.url).href)};
    const [sound, trapping] = ${JSON.stringify([bytes32, trappingIn(bytes32, 'warm_paths')].map(bytes => Buffer.from(bytes).toString('base64')))}
      .map(text => new WebAssembly.Module(Buffer.from(text, 'base64')));
    const [{ params, inputs }] = SHORTEST_PATHS.examples;
    const gang = startNodeGang(3);
    for (const transport of ['shared', 'handed']) {
      const run = module => runOnGang(gang, SHORTEST_PATHS, { params, inputs: inputs(makeStream(1)), members: 3, transport, module });
      // The module that traps first: a worker warms the kernels once.
      const stopped = await run(trapping);
      const whole = await run(sound);
      assert.deepEqual(stopped.outputs, whole.outputs, transport);
      assert.deepEqual(stopped.summary, whole.summary, transport);
    }
    await gang.close();
  `;
  // Read from its standard input: the two modules are longer than a command line may be on Windows.
  const run = runChild(process.execPath, ['--input-type=module', '-'], { encoding: 'utf8', input: script });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr.split(WARM_UP_FAILED).length - 1, 1, run.stderr);
  assert.match(run.stderr, /RuntimeError: unreachable/);
});

/**
 * A module as a linker makes one: a function `f` that answers an integer, an
 * imported shared memory, and the function table and the stack pointer a
 * linker always emits. `body`: the instructions of `f`. `data`: with a data
 * section.
 */
function linkedModule({ body, data = false }) {
  const section = (id, bytes) => [id, bytes.length, ...bytes];
  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    // type 0: () -> i32
    ...section(1, [0x01, 0x60, 0x00, 0x01, 0x7f]),
    // import env.memory: shared, 1 page of 1
    ...section(2, [0x01, 0x03, ...Buffer.from('env'), 0x06, ...Buffer.from('memory'), 0x02, 0x03, 0x01, 0x01]),
    ...section(3, [0x01, 0x00]),
    // a function table of one entry
    ...section(4, [0x01, 0x70, 0x00, 0x01]),
    // global 0, the stack pointer: a mutable i32 that starts at 65,536
    ...section(6, [0x01, 0x7f, 0x01, 0x41, 0x80, 0x80, 0x04, 0x0b]),
    ...section(7, [0x01, 0x01, 0x66, 0x00, 0x00]),
    ...section(10, [0x01, body.length + 2, 0x00, ...body, 0x0b]),
    ...(data ? section(11, [0x00]) : []),
  ]);
}

test('the build ships a module without the linker\'s stack pointer and table, and refuses a kernel that has a stack or static data', () => {
  const [module32] = MODULES;
  const I32_CONST_7 = [0x41, 0x07];
  const GLOBAL_GET_0 = [0x23, 0x00];
  const shipped = shippedModule(linkedModule({ body: I32_CONST_7 }), module32);
  assert.deepEqual(sectionsOf(shipped).map(({ id }) => id), [1, 2, 3, 7, 10], 'no table, no global');
  const compiled = new WebAssembly.Module(shipped);
  assert.deepEqual(WebAssembly.Module.imports(compiled), [{ module: 'env', name: 'memory', kind: 'memory' }]);
  // The import takes a memory of one page and of the most a 32-bit memory has.
  for (const pages of [1, module32.maximumPages]) {
    const memory = new WebAssembly.Memory({ initial: 1, maximum: pages, shared: true });
    assert.equal(/** @type {Function} */ (new WebAssembly.Instance(compiled, { env: { memory } }).exports.f)(), 7);
  }
  // The same module is refused once its function reads the stack pointer (it keeps something on
  // a stack), and once it has a data section.
  assert.throws(() => shippedModule(linkedModule({ body: GLOBAL_GET_0 }), module32), Error);
  assert.throws(() => shippedModule(linkedModule({ body: I32_CONST_7, data: true }), module32), Error);
});

test('the modules are what the pinned zig builds from the sources (where the build cache holds zig)', t => {
  if (!zigIsCached()) {
    t.skip('zig 0.13.0 is not in node_modules/.cache/wasm-codecs (node scripts/build-wasm-numerics.mjs fetches it)');
    return;
  }
  const run = runChild(process.execPath, [path.join(ROOT, 'scripts', 'build-wasm-numerics.mjs'), '--check', '--offline'], { encoding: 'utf8' });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test('the rounds\' work is stated by the distances they measure: as many counts a distance in a latent four times as large', () => {
  const statedOverMeasured = [6000, 24000].map(cells => {
    const latent = exampleLatent(makeStream(3), cells, 24);
    const params = { ...neighborSearchParams({ cells, dimensions: 24, k: 14 }), seed: 11 };
    // The forest's distances are those of the same search with no round after it.
    const [whole, forest] = [params.rounds, 0].map(rounds => (
      runInline(NEIGHBOR_SEARCH, { params: { ...params, rounds }, inputs: { latent: latent.slice() }, kernels: binary }).summary.evaluations
    ));
    const { count } = workOf(NEIGHBOR_SEARCH, shapeOf(NEIGHBOR_SEARCH, params, { latent: latent.length }), params).find(({ phase }) => phase === 'join');
    return count / (whole - forest);
  });
  const ratio = statedOverMeasured[0] / statedOverMeasured[1];
  assert.ok(ratio > 1 / 1.2 && ratio < 1.2, `counts stated a distance measured, at 6,000 and at 24,000 cells: ${statedOverMeasured.map(each => each.toFixed(1)).join(' and ')}`);
});

test('the columns a round joins grow with k with no step, and their candidates as the columns searched do', () => {
  for (const [cells, dimensions] of [[561_947, 24], [561_947, 50], [4_000_000, 50]]) {
    const floor = neighborSearchParams({ cells, dimensions, k: 1 }).kappa;
    let before = null;
    for (let k = 1; k <= 400; k++) {
      const { kappa, join } = neighborSearchParams({ cells, dimensions, k });
      if (before !== null) {
        // One more column searched adds at most one column joined.
        assert.ok(join >= before.join && join - before.join <= 1, `k = ${k}: ${before.join} then ${join} columns joined`);
      }
      // The pairs a round compares a cell with, (2 · join)², against the floor's, as the columns searched against it.
      assert.ok(Math.abs((join * join) / (floor * floor) - kappa / floor) <= (2 * join + 1) / (floor * floor), `k = ${k}: ${join} columns joined of ${kappa}`);
      before = { join };
    }
  }
});

test('the rule asks no more of a smaller latent than of a larger one, and the exact search takes the small ones', () => {
  for (const dimensions of [2, 10, 24, 50, 100]) {
    for (const k of [5, 14, 15, 29, 30, 100]) {
      let before = null;
      for (let cells = 1000; cells <= 64e6; cells *= 2) {
        const params = neighborSearchParams({ cells, dimensions, k });
        const what = `${cells} cells, ${dimensions} dimensions, k = ${k}`;
        assert.equal(params.d, dimensions, what);
        assert.equal(params.k, k, what);
        assert.ok(params.kappa >= k, `${what}: at least k columns are searched`);
        assert.ok(params.join >= 1 && params.join <= params.kappa, `${what}: a round joins at most the columns searched`);
        // Where k is within the rule's own columns, every column is joined.
        const floor = neighborSearchParams({ cells, dimensions, k: 1 }).kappa;
        if (k <= floor) assert.equal(params.join, params.kappa, `${what}: every column joined`);
        else assert.ok(params.join > floor && params.join < params.kappa, `${what}: more columns joined than the floor's, fewer than searched`);
        if (before !== null) {
          assert.ok(params.trees >= before.trees, `${what}: no fewer trees than half the cells get`);
          assert.ok(params.kappa >= before.kappa, `${what}: no fewer columns searched than half the cells get`);
          assert.ok(params.join >= before.join, `${what}: no fewer columns joined than half the cells get`);
        }
        before = params;
      }
    }
  }
  assert.equal(neighborProgramFor(EXACT_BELOW_CELLS - 1), NEIGHBOR_EXACT);
  assert.equal(neighborProgramFor(EXACT_BELOW_CELLS), NEIGHBOR_SEARCH);
});

test('a search in sets compares whole where it says it does: a small set, and any set few queries ask of', () => {
  const run = (rows, queries) => runInline(SET_SEARCH, { params: { d: 3, k: 2, sizes: [rows], queries }, inputs: { latent: exampleLatent(makeStream(rows), rows + queries, 3), order: new Int32Array(0) }, kernels: binary }).summary;
  const cut = 4768;
  for (const [rows, queries, whole] of [[4095, 4 * cut, true], [4096, cut - 1, true], [4096, cut, false]]) {
    assert.equal(searchesWhole([rows], queries), whole, `${rows} rows, ${queries} queries`);
    assert.equal(run(rows, queries).looked === 0, whole, `${rows} rows, ${queries} queries`);
  }
  // More queries never go back to comparing whole, and the more rows, the more queries it takes to leave it.
  for (let rows = 4096, least = 0; rows <= 64e6; rows *= 2) {
    let queries = 1000;
    while (searchesWhole([rows], queries)) queries += 100;
    assert.ok(queries >= least && !searchesWhole([rows], 2 * queries), `${rows} rows, ${queries} queries`);
    least = queries;
  }
  // Every row of the sets a query: one set cut is not all compared whole.
  assert.equal(searchesWhole([4095, 4095]), true);
  assert.equal(searchesWhole([4095, 40000]), false);
});

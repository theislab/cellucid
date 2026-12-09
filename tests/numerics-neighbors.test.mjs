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
 *   finite left out, fewer cells than neighbours), and so does its search of
 *   queries against a reference;
 * - every row of the approximate search, of a cell or of a query, is a row
 *   the exact search could have made of its cells, its recall meets the bar
 *   the defaults are held to, and the recall and the distance ratio it
 *   reports are its own; a query equal to a reference cell finds it first,
 *   at no distance;
 * - a search with queries gives the same bytes in one thread and on eight
 *   members over both transports;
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
import { NEIGHBOR_EXACT, exampleLatent, exampleQueries } from '../assets/js/numerics/programs/neighbor-exact.js';
import {
  EXACT_BELOW_CELLS, EXACT_BELOW_QUERIES, NEIGHBOR_SEARCH, RECALL_BAR, RECALL_SAMPLE, neighborProgramFor, neighborSearchParams, querySearchParams,
} from '../assets/js/numerics/programs/neighbor-search.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { twin } from './helpers/numerics-twin.mjs';
import { numericsWasm, numericsWasm64 } from '../assets/workers/scripts.js';
import { WORKER_ASSETS } from '../scripts/build-worker-bundles.mjs';
import { MODULES, memory64Compiles, sectionsOf, shippedModule } from '../scripts/build-wasm-numerics.mjs';
import { zigIsCached } from '../scripts/lib/wasm-toolchain.mjs';
import { runOnGang, startNodeGang } from './helpers/node-gang.mjs';
import { runChild } from './helpers/sync-child.mjs';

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

/**
 * Every cell's k nearest other cells by comparing all pairs: nearest first, equal distances by the smaller cell.
 * With `queries`, the latent's last rows are searched instead, each among the rows before them.
 */
function bruteForce(latent, d, k, queries = 0) {
  const n = latent.length / d;
  const among = n - queries;
  const searched = queries > 0 ? queries : n;
  const first = queries > 0 ? among : 0;
  const indices = new Int32Array(searched * k).fill(-1);
  const distances = new Float32Array(searched * k).fill(Infinity);
  for (let row = 0; row < searched; row++) {
    const i = first + row;
    if (!isCell(latent, d, i)) continue;
    const others = [];
    for (let j = 0; j < among; j++) {
      if (j !== i && isCell(latent, d, j)) others.push([squaredDistance(latent, d, i, j), j]);
    }
    others.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
    others.slice(0, k).forEach(([distance, j], at) => {
      indices[row * k + at] = j;
      distances[row * k + at] = distance;
    });
  }
  return { indices, distances };
}

/** A search's examples of one kind: those of every cell, or those with queries. */
const examplesOf = (program, withQueries) => program.examples.filter(example => (example.params.queries ?? 0) > 0 === withQueries);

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
  for (const example of examplesOf(NEIGHBOR_EXACT, false)) {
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

test('the exact search of queries is a brute-force search of each among the reference rows, and a query equal to a reference cell finds it first', () => {
  for (const example of examplesOf(NEIGHBOR_EXACT, true)) {
    const inputs = example.inputs(makeStream(1));
    const { d, k, queries } = example.params;
    const references = inputs.latent.length / d - queries;
    const truth = bruteForce(inputs.latent, d, k, queries);
    const { outputs, summary } = runInline(NEIGHBOR_EXACT, { params: example.params, inputs, kernels: binary });
    assert.deepEqual(outputs.knnIndices, truth.indices, example.name);
    assert.deepEqual(outputs.knnDistances, truth.distances, example.name);
    const finiteOf = (from, to) => Array.from({ length: to - from }, (_, at) => isCell(inputs.latent, d, from + at)).filter(Boolean).length;
    assert.deepEqual(
      [summary.cells, summary.nonFinite, summary.references, summary.referencesNonFinite],
      [finiteOf(references, references + queries), queries - finiteOf(references, references + queries), finiteOf(0, references), references - finiteOf(0, references)],
      example.name,
    );
  }
});

/**
 * The query rows of a search with queries that equal a finite reference row: the row each equals, the smallest
 * where several do.
 */
function copiesOf(latent, d, queries) {
  const references = latent.length / d - queries;
  const copies = [];
  for (let q = 0; q < queries; q++) {
    const row = latent.subarray((references + q) * d, (references + q + 1) * d);
    if (!row.every(Number.isFinite)) continue;
    for (let j = 0; j < references; j++) {
      if (latent.subarray(j * d, (j + 1) * d).every((value, t) => value === row[t])) {
        copies.push([q, j]);
        break;
      }
    }
  }
  return copies;
}

test('a query equal to a reference cell finds it first, at no distance, in both searches', () => {
  for (const program of [NEIGHBOR_EXACT, NEIGHBOR_SEARCH]) {
    for (const example of examplesOf(program, true)) {
      const inputs = example.inputs(makeStream(1));
      const { d, queries } = example.params;
      const k = example.params.kQuery ?? example.params.k;
      const copies = copiesOf(inputs.latent, d, queries);
      const { outputs } = runInline(program, { params: example.params, inputs, kernels: binary });
      for (const [q, j] of copies) {
        assert.equal(outputs.knnIndices[q * k], j, `${program.id}, ${example.name}: query ${q}`);
        assert.equal(outputs.knnDistances[q * k], 0, `${program.id}, ${example.name}: query ${q}`);
      }
    }
  }
  // The examples hold such queries.
  assert.ok(copiesOf(examplesOf(NEIGHBOR_SEARCH, true)[0].inputs(makeStream(1)).latent, 13, 300).length >= 50);
});

test('a row of the approximate search holds true distances of other cells, nearest first, and the recall and distance ratio it reports are its own', () => {
  for (const example of examplesOf(NEIGHBOR_SEARCH, false)) {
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

test('a query\'s row of the approximate search holds true distances of reference cells, nearest first, and the recall and distance ratio it reports are its own', () => {
  for (const example of examplesOf(NEIGHBOR_SEARCH, true)) {
    const inputs = example.inputs(makeStream(1));
    const { d, queries, kQuery: k } = example.params;
    const { latent } = inputs;
    const references = latent.length / d - queries;
    const { outputs, summary } = runInline(NEIGHBOR_SEARCH, { params: example.params, inputs, kernels: binary });
    const cells = Array.from({ length: references + queries }, (_, i) => isCell(latent, d, i));
    const referenceCells = cells.slice(0, references).filter(Boolean).length;
    assert.deepEqual(
      [summary.cells, summary.nonFinite, summary.references, summary.referencesNonFinite],
      [cells.slice(references).filter(Boolean).length, cells.slice(references).filter(cell => !cell).length, referenceCells, references - referenceCells],
      example.name,
    );
    assert.equal(outputs.knnIndices.length, queries * k, example.name);
    for (let q = 0; q < queries; q++) {
      const i = references + q;
      const row = [...outputs.knnIndices.subarray(q * k, (q + 1) * k)];
      const held = row.filter(j => j >= 0);
      const where = `${example.name}, query ${q}`;
      assert.deepEqual(row.slice(held.length), new Array(k - held.length).fill(-1), `${where}: the empty entries are the last`);
      // A finite query meets at least the reference cells of its leaf, and keeps them all where there are no more than k.
      assert.equal(held.length, cells[i] ? Math.min(k, referenceCells) : 0, `${where}: every reference cell it can have, up to k`);
      assert.equal(new Set(held).size, held.length, `${where}: no cell twice`);
      assert.ok(held.every(j => j < references && cells[j]), `${where}: finite reference cells only`);
      row.forEach((j, at) => {
        const distance = outputs.knnDistances[q * k + at];
        assert.equal(distance, j < 0 ? Infinity : squaredDistance(latent, d, i, j), `${where}: the distance of entry ${at}`);
        if (at === 0 || j < 0) return;
        const before = outputs.knnDistances[q * k + at - 1];
        assert.ok(before < distance || (before === distance && row[at - 1] < j), `${where}: entry ${at} follows entry ${at - 1}`);
      });
    }
    // Every query row is sampled when there are no more than the sample takes.
    assert.ok(queries <= RECALL_SAMPLE);
    const truth = bruteForce(latent, d, k, queries);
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

test('a search with queries gives the same bytes in one thread and on eight members over both transports, and its reference takes the rounds the reference alone takes', async t => {
  const gang = startNodeGang(8);
  t.after(() => gang.close());
  // Enough reference rows and queries for many units of every phase.
  const [references, queries, d] = [7000, 2600, 24];
  const latent = exampleQueries(makeStream(5), references, queries, d);
  const params = { ...querySearchParams({ cells: references, queries, dimensions: d, k: 15 }), seed: 3 };
  const inline = runInline(NEIGHBOR_SEARCH, { params, inputs: { latent: latent.slice() }, kernels: binary });
  for (const transport of ['shared', 'handed']) {
    const run = await runOnGang(gang, NEIGHBOR_SEARCH, { params, inputs: { latent: latent.slice() }, members: 8, transport, module: binary });
    assert.deepEqual(run.outputs.knnIndices, inline.outputs.knnIndices, transport);
    assert.deepEqual(run.outputs.knnDistances, inline.outputs.knnDistances, transport);
    assert.deepEqual(run.summary, inline.summary, transport);
  }
  // The rounds the reference took are those of a search of the reference's rows alone, under the same parameters.
  const { queries: _queries, kQuery: _kQuery, kappaQuery: _kappaQuery, epsilon: _epsilon, ...alone } = params;
  const own = runInline(NEIGHBOR_SEARCH, { params: alone, inputs: { latent: latent.slice(0, references * d) }, kernels: binary });
  assert.equal(inline.summary.rounds, own.summary.rounds);
  assert.equal(inline.summary.references, own.summary.cells);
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

test('the parameters the rule gives a search of queries reach the recall bar on clustered cells', () => {
  // The fewest queries the walk is given, against the smallest reference the self search is given.
  const [references, queries] = [EXACT_BELOW_CELLS, EXACT_BELOW_QUERIES];
  for (const [d, k] of [[24, 15], [50, 5], [50, 15], [50, 30]]) {
    const latent = exampleQueries(makeStream(d + k), references, queries, d);
    const params = { ...querySearchParams({ cells: references, queries, dimensions: d, k }), seed: 11 };
    const { summary } = runInline(NEIGHBOR_SEARCH, { params, inputs: { latent }, kernels: binary });
    const what = `${d} dimensions, k = ${k}`;
    assert.ok(summary.recallSampled >= RECALL_SAMPLE - 1, `${what}: the sampled finite queries`);
    assert.ok(summary.recallMean >= RECALL_BAR.mean, `${what}: mean recall ${summary.recallMean}`);
    assert.ok(summary.recallP1 >= RECALL_BAR.firstPercentile, `${what}: 1st percentile of recall ${summary.recallP1}`);
  }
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
  for (const [bytes, { path: file, memory64 }] of [[bytes32, MODULES[0]], [bytes64, MODULES[1]]]) {
    if (memory64 && !memory64Compiles()) continue;
    const module = new WebAssembly.Module(bytes);
    assert.deepEqual(WebAssembly.Module.imports(module), [{ module: 'env', name: 'memory', kind: 'memory' }], file);
    assert.deepEqual(WebAssembly.Module.exports(module).map(({ name }) => name).sort(), twinNames, file);
    assert.ok(WebAssembly.Module.exports(module).every(({ kind }) => kind === 'function'), `${file}: no memory, table or global of its own`);
  }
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
  if (!zigIsCached() || !memory64Compiles()) {
    t.skip('zig 0.13.0 is not in node_modules/.cache/wasm-codecs (node scripts/build-wasm-numerics.mjs fetches it), or this Node compiles no 64-bit memory');
    return;
  }
  const run = runChild(process.execPath, [path.join(ROOT, 'scripts', 'build-wasm-numerics.mjs'), '--check', '--offline'], { encoding: 'utf8' });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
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

test('a search of queries asks no less of a larger reference or more queries, keeps k at the fewest, and the exact search takes the few queries at any reference', () => {
  for (const dimensions of [24, 50]) {
    for (const k of [1, 5, 15, 30, 90]) {
      let before = null;
      for (let cells = 1000; cells <= 64e6; cells *= 2) {
        const params = querySearchParams({ cells, queries: 1000, dimensions, k });
        const what = `${cells} reference cells, ${dimensions} dimensions, k = ${k}`;
        assert.equal(params.kQuery, k, what);
        assert.ok(params.kappaQuery >= k, `${what}: a walk keeps at least k cells`);
        assert.ok(params.k >= 2 * k - 1, `${what}: the walk follows at least 2k - 1 columns of the reference's lists`);
        // The reference's own parameters are the search's rule at the columns the walk follows.
        const { queries: _queries, kQuery: _kQuery, kappaQuery: _kappaQuery, epsilon: _epsilon, ...own } = params;
        assert.deepEqual(own, neighborSearchParams({ cells, dimensions, k: params.k }), what);
        if (before !== null) for (const name of ['k', 'kappa', 'join', 'trees', 'kappaQuery']) assert.ok(params[name] >= before[name], `${what}: ${name}`);
        before = params;
      }
    }
  }
  for (const cells of [1, 2000, EXACT_BELOW_CELLS, 281099, 4e6]) {
    assert.equal(neighborProgramFor(cells, EXACT_BELOW_QUERIES - 1), NEIGHBOR_EXACT, `${cells} reference cells`);
    assert.equal(neighborProgramFor(cells, EXACT_BELOW_QUERIES), NEIGHBOR_SEARCH, `${cells} reference cells`);
  }
});

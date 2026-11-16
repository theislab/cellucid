/**
 * Mounted elements (`data/anndata/reader/mounted.js`,
 * `views/mounted.js`): what a computation made is presented by the reader
 * as part of the dataset, and read through the code that reads a stored
 * element.
 *
 * The proof is by twins (`helpers/mounted-twins.mjs`): the same dataset
 * with a set of elements stored in the file, and without them but with the
 * same elements kept in the computed store and mounted. For every request
 * the reader worker answers, the two answer alike:
 *
 * - on a file in its own order and one in priority order, a MuData store,
 *   every cell open in file order or in an order of the opening's, a
 *   subsample, and an opening read again with other cells;
 * - with every cell in the scope, and with a scope that leaves cells out
 *   (the missing category, NaN, a masked value, no edge there);
 * - the worker's requests are walked by name: one this file does not hold
 *   to its twin, or say why it reads no element, fails.
 *
 * And of the mount itself: the difference it applies and the order of the
 * keys, a result whose values are not here standing in (and refusing its
 * value reads until it is made), the copy of a dataset with mounted
 * elements, what the page's side takes of a mount, and how long the reader
 * holds the cells of a scope (while a mounted element is of it, counted
 * while held; a later mount, a computation's read and a save find them
 * again in the computed store).
 *
 * Without it a computed column, embedding or graph would be a second kind
 * of data that some part of the app reads otherwise, or not at all.
 */
import assert from 'node:assert/strict';
import { openSync, readFileSync, writeSync, closeSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { createMappingLayoutProvider } from '../assets/js/app/state/managers/mapping-manager.js';
import { AnnDataReaderClient } from '../assets/js/data/anndata-reader-client.js';
import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { BaseAnnDataAdapter } from '../assets/js/data/base-anndata-adapter.js';
import { checkObsFields } from '../assets/js/data/data-loaders.js';
import { mappingEmbeddingPath, obsmIndexOf } from '../assets/js/data/data-mapping-candidates.js';
import { DimensionManager } from '../assets/js/data/dimension-manager.js';
import { canonicalJson } from '../assets/js/data/anndata/transcode/kept-format.js';
import { cellSetDigest } from '../assets/js/data/cell-identity.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { removeComputedResults } from '../assets/js/data/kept/computed-results.js';
import { memoryReport } from '../assets/js/data/memory-budget.js';
import { createComputedStore } from '../assets/js/data/kept/computed-store.js';
import { COMPUTED_NOT_MADE } from '../assets/js/data/kept/not-made.js';
import { sha256Hex } from '../assets/js/utils/sha256.js';
import { compareCopy, copyToMemory, openCopy } from './helpers/anndata-copy.mjs';
import { openReader } from './helpers/anndata-store.mjs';
import { CLUSTERS, describeTwins, pickedFolder } from './helpers/mounted-twins.mjs';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import './helpers/anndata-reader-in-process.mjs';

const idOf = recipe => sha256Hex(new TextEncoder().encode(canonicalJson(recipe)));

/** A storage that is this realm's own for the test (the reader worker's store names no environment). */
function storage(t) {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  return disk;
}

/** A tab's reader worker: its requests by name, answered as the page's client is. */
function worker(t) {
  const handle = createAnnDataReaderHandler({ post: () => {} });
  let next = 1;
  const call = async (method, ...args) => {
    const { reply } = await handle({ id: next++, method, args });
    if (reply.error) throw Object.assign(new Error(reply.error.message), { code: reply.error.code ?? null, details: reply.error.details ?? null });
    return reply.result;
  };
  t.after(() => call('close'));
  return Object.assign(call, { methods: handle.methods });
}

/** What a mount request says of a scope: its digest, and its cells. */
const scopeOf = twins => (twins.scope === null ? { digest: null } : { digest: cellSetDigest(twins.n, twins.scope), cells: twins.scope });

/** Store the twins' elements as one result of the open dataset and answer the mount request that presents them. */
async function compute(call, twins, { method = 'twin', keep = () => true } = {}) {
  const recipe = { method, params: {}, inputs: [], scope: { cells: scopeOf(twins).digest, n: twins.scope?.length ?? twins.n }, seed: 0, keys: {} };
  const id = await idOf(recipe);
  const claim = await call('computedClaim', id);
  let elements;
  if (claim.record !== undefined) elements = claim.record.elements;
  else {
    elements = [];
    for (const element of twins.elements.filter(keep)) elements.push(await call('computedPut', claim.write, structuredClone(element)));
    await call('computedFinish', claim.write, { recipe, method });
  }
  return { id, scope: scopeOf(twins), elements: elements.map(({ slot, key, modality, about }) => ({ slot, key, modality, about })) };
}

/** The two twins opened in workers of their own, the computed one with its elements mounted. */
async function openTwins(t, twins, { cellSubset = null } = {}) {
  const stored = worker(t);
  const mounted = worker(t);
  await stored('open', { source: pickedFolder(twins.stored, 'stored.zarr'), cellSubset });
  await mounted('open', { source: pickedFolder(twins.base, 'computed.zarr'), cellSubset });
  const request = await compute(mounted, twins);
  const snapshot = await mounted('mount', [request]);
  return { stored, mounted, request, snapshot };
}

/** An array in shared memory for a read to fill (`numerics/engine/handoff.js`), and the array as filled. */
function sharedTarget(type, length, row = 1) {
  const Type = { f32: Float32Array, i32: Int32Array }[type];
  const buffer = new SharedArrayBuffer(Math.max(1, length) * Type.BYTES_PER_ELEMENT);
  return { handoff: { type, length, row, shared: { buffer, byteOffset: 0 } }, filled: () => new Type(buffer, 0, length).slice() };
}

/** The scopes a computation's reads are asked for: every cell, and three cells in four of the file's. */
const readScopes = () => [null, Uint32Array.from({ length: N }, (_, i) => i).filter(i => i % 4 !== 2)];

/** A graph among a scope's cells, filled as a computation asks for it: its rows, each row's entries by partner. */
async function filledGraph(call, cells, check) {
  const scope = await call('defineScope', cells);
  const shape = await call('graphShape', 'neighbors_graph', { scope: scope.digest });
  const targets = { indptr: sharedTarget('i32', shape.n + 1), indices: sharedTarget('i32', shape.nnzBound), data: sharedTarget('f32', shape.nnzBound) };
  const answer = await call('fillGraph', 'neighbors_graph', { scope: scope.digest, check, targets: Object.fromEntries(Object.entries(targets).map(([name, target]) => [name, target.handoff])) });
  const [indptr, indices, data] = [targets.indptr.filled(), targets.indices.filled(), targets.data.filled()];
  // Rows handed over unchecked keep the order they are stored in: a row is its entries, whatever their order.
  const rows = Array.from({ length: shape.n }, (_, row) => Array.from({ length: indptr[row + 1] - indptr[row] }, (_, i) => [indices[indptr[row] + i], data[indptr[row] + i]]).sort((a, b) => a[0] - b[0]));
  return { n: shape.n, float32: shape.float32, answer, indptr, rows, ...(check === 'symmetric' ? { indices: indices.slice(0, answer.nnz), data: data.slice(0, answer.nnz) } : {}) };
}

/** Neighbor rows compared as what they are: each cell's neighbors, a set. */
const neighborSets = rows => (rows === null ? null : Array.from({ length: rows.offsets.length - 1 }, (_, i) => Array.from(rows.neighbors.subarray(rows.offsets[i], rows.offsets[i + 1])).sort((a, b) => a - b)));

/**
 * Every request the worker answers: the calls that hold a mounted element
 * to its stored twin (`calls(context)`, each `[args…]`, with `as` where the
 * answers are compared as something other than they are), or why the
 * request reads no element a computation can make.
 */
const REQUESTS = {
  open: 'opens the dataset',
  describe: 'describes another store',
  close: 'closes the dataset',
  clearCache: 'drops what was read',
  computedClaim: 'writes the computed store',
  computedPut: 'writes the computed store',
  computedFinish: 'writes the computed store',
  computedAbort: 'writes the computed store',
  computedRead: 'reads the computed store by result, not by element of the dataset',
  computedRecord: 'asks the computed store whether a result is kept, and reads no element',
  computedRefer: 'records who refers to results',
  mount: 'is the mount',
  mounted: 'answers the mount',
  openRoute: 'opens a gene route',
  replaceRoutePort: 'replaces a gene route\'s port',
  closeRoute: 'closes a gene route',
  prepareMatrix: 'prepares an expression matrix, which is never mounted',
  geneReadPlan: 'plans an expression matrix\'s reads',
  geneSampleNow: 'answers the gene sample',
  geneSampleOf: 'answers the gene sample',
  geneSampleCost: 'prices the gene sample',
  growGeneSample: 'grows the gene sample',
  getMatrixColumns: 'reads genes, as getMatrixColumn does',
  getMatrixColumnsSparse: 'reads genes, as getMatrixColumn does',
  readMatrixRows: 'reads cells\' genes',
  matrixRowsCost: 'prices cells\' genes',
  getMatrixCellSubset: 'reads cells\' genes',
  deliverColumns: 'delivers genes over a route',
  deliverCellSubset: 'delivers cells\' genes over a route',
  releaseObsField: 'lets a field\'s values go',
  readStoredOutlierQuantiles: 'reads quantiles the file stores of its own fields',
  storedOutlierQuantilesBytes: 'prices quantiles the file stores of its own fields',
  writeAnnDataCopy: 'writes the stored root, held to its twin by the copy test below',
  // A gene is read the same with elements mounted beside the matrix.
  getMatrixColumn: { calls: () => [['X', 1], ['X', 4]] },
  readVarNames: { calls: () => [['X', null]] },
  readObsNames: { calls: ({ n }) => [[null], [[0, Math.min(n, 12)]]] },
  probeMapping: { calls: () => [[{ counts: false }], [{ counts: true }]] },
  getDatasetMetadata: { calls: () => [[]] },
  getObsFieldKind: { calls: () => OBS.map(key => [key]) },
  getObsFieldInfo: { calls: () => OBS.map(key => [key]) },
  getObsField: { calls: ({ n }) => OBS.flatMap(key => [[key], [key, [Math.floor(n / 5), Math.floor(n / 2)]]]) },
  subsampleRepresentation: { calls: () => [['leiden'], ['batch']] },
  readEmbedding: { calls: ({ n }) => [['X_umap', [0, 1], true], ['X_umap', [1, 0], false], ['X_zpca', [0, 2, 3], true], ['X_umap', [0, 1], true, [3, Math.floor(n / 3)]]] },
  readVectorField: { calls: () => [['X_zpca', [0, 1], { key: 'X_umap', columns: [0, 1] }, true]] },
  readCellOrderDigest: { calls: () => [['X_umap', [0, 1]], ['X_zpca', [1, 2]]] },
  readObsmColumns: { calls: ({ n }) => [['X_zpca', [1, 3]], ['X_umap', [0], [2, Math.floor(n / 2)]], ['X_zpca', [0, 1, 2, 3], null, Uint32Array.of(1, 5, n - 1)]] },
  describeLatentOutliers: { calls: () => [['X_zpca', 4]], as: ({ storedBytes: _stored, ...rest }) => rest },
  latentOutlierQuantiles: { calls: () => [['X_zpca', 4, [{ key: 'batch', codes: null }], 3]], skip: 'asked with a field\'s codes, which the adapter test passes' },
  readVarFlags: { calls: () => [['X', 'z_variable']] },
  readCopyTarget: { calls: () => [[['leiden', 'pseudotime', 'n_neighbors', 'is_root', 'batch']]] },
  hasConnectivities: { calls: () => [['neighbors_graph'], ['absent']] },
  // The edges themselves: the arrays may be made with room they did not need.
  getConnectivityEdges: { calls: () => [['neighbors_graph']], as: edges => (edges === null ? null : { ...edges, partners: edges.partners.slice(0, edges.nEdges), strengths: edges.strengths.slice(0, edges.nEdges) }) },
  getConnectivityRows: { calls: ({ n }) => [['neighbors_graph', Uint32Array.of(1, Math.floor(n / 3), n - 2)]], as: neighborSets },
  // After its edges were read: how much of the graph the subsample keeps.
  subsampleGraphShare: { calls: () => [['neighbors_graph']] },
  // What a computation reads (`reader/compute-reads.js`): a scope's rows of a computed latent space and of a
  // computed graph, filled where the computation holds them, and a computed `uns` record.
  defineScope: { calls: () => readScopes().map(cells => [cells]) },
  scopeCells: 'answers the cells of a scope, which are no element',
  releaseScopes: 'says the work that named scopes has ended, which reads no element',
  fillObsmRows: {
    async run(call) {
      const filled = [];
      for (const cells of readScopes()) {
        const scope = await call('defineScope', cells);
        for (const [key, columns, width] of [['X_zpca', null, 4], ['X_umap', [1, 2], 1]]) {
          const target = sharedTarget('f32', scope.n * width, width);
          filled.push({ answer: await call('fillObsmRows', key, { scope: scope.digest, columns, target: target.handoff }), values: target.filled() });
        }
      }
      return filled;
    },
  },
  graphShape: { calls: () => [['neighbors_graph', { scope: null }]], as: ({ n, float32 }) => ({ n, float32 }) },
  fillGraph: {
    async run(call) {
      const filled = [];
      for (const cells of readScopes()) for (const check of ['symmetric', 'rows']) filled.push(await filledGraph(call, cells, check));
      return filled;
    },
  },
  readUns: { calls: () => [['zneighbors'], [['zneighbors', 'params']], ['absent']] },
};
const OBS = ['leiden', 'pseudotime', 'n_neighbors', 'is_root', 'batch', 'depth'];

/** Hold every request of the worker to the twins: the same answer, or the same refusal. */
async function sameAnswers(t, { stored, mounted }, context, { modalities = false } = {}) {
  for (const method of mounted.methods) {
    assert.ok(Object.hasOwn(REQUESTS, method), `the reader's request '${method}' is held to no twin: add it to REQUESTS, with its calls or why it reads no computed element`);
    const entry = REQUESTS[method];
    if (typeof entry === 'string' || entry.skip !== undefined) continue;
    if (entry.run !== undefined) {
      // A request answered where its caller holds the answer: each twin is asked, and what was filled compared.
      const answer = call => entry.run(call, context).then(value => ({ value }), error => ({ refused: error.message }));
      const [expected, actual] = [await answer(stored), await answer(mounted)];
      assert.deepEqual(actual, expected, method);
      assert.ok(!('refused' in expected), `${method} answers for the stored twin: ${expected.refused}`);
      continue;
    }
    for (const args of entry.calls(context)) {
      // A MuData store names its features by modality.
      const given = modalities && (method === 'readVarFlags' || method === 'readVarNames') ? ['mod/rna', ...args.slice(1)] : args;
      const answer = call => call(method, ...structuredClone(given)).then(value => ({ value: entry.as === undefined ? value : entry.as(value) }), error => ({ refused: error.message }));
      const [expected, actual] = [await answer(stored), await answer(mounted)];
      assert.deepEqual(actual, expected, `${method}(${JSON.stringify(given).slice(0, 80)})`);
      assert.ok(method === 'subsampleRepresentation' || method === 'hasConnectivities' || !('refused' in expected) || context.mayRefuse?.(method, given), `${method}(${JSON.stringify(given).slice(0, 80)}) answers for the stored twin: ${expected.refused}`);
    }
  }
}

/** A scope that leaves out a third of `n` cells. */
const twoThirds = n => Uint32Array.from({ length: n }, (_, i) => i).filter(i => i % 3 !== 1);

const N = 240;
const OPENINGS = {
  'every cell, in file order': null,
  'every cell, in an order of the opening': { mode: 'all', order: { method: 'blocks', seed: 0, blockSize: 25 } },
  'a subsample': { mode: 'subsample', method: 'uniform', k: 90, seed: 7 },
};
const FIXTURES = {
  'a file in its own order': { n: N },
  'a file in priority order': { n: N, order: 'priority' },
  'a scope that leaves cells out': { n: N, scope: twoThirds(N) },
  'a file in priority order and a scope that leaves cells out': { n: N, order: 'priority', scope: twoThirds(N) },
  'a MuData store': { n: N, modalities: true },
};

for (const [fixture, described] of Object.entries(FIXTURES)) {
  for (const [opening, cellSubset] of Object.entries(OPENINGS)) {
    test(`a mounted element answers every request as its stored twin does: ${fixture}, ${opening}`, async t => {
      storage(t);
      const twins = describeTwins(described);
      const opened = await openTwins(t, twins, { cellSubset });
      assert.deepEqual(opened.snapshot.added, twins.refs);
      assert.ok(opened.snapshot.results.every(result => result.made && result.reason === null));
      const n = (await opened.mounted('probeMapping', { counts: false })).nObs;
      await sameAnswers(t, opened, { n }, { modalities: described.modalities === true });
    });
  }
}

test('an opening read again with other cells keeps the mount: the cells it adds are outside a scope they were not in', async t => {
  storage(t);
  // The elements were computed on a third of the cells; the opening grows from a subsample to more cells, then to every cell.
  const twins = describeTwins({ n: N, order: 'priority', scope: twoThirds(N) });
  const opened = await openTwins(t, twins, { cellSubset: { mode: 'subsample', method: 'uniform', k: 60, seed: 3 } });
  for (const cellSubset of [{ mode: 'subsample', method: 'uniform', k: 150, seed: 3 }, { mode: 'all' }, { mode: 'subsample', method: 'uniform', k: 40, seed: 9 }]) {
    for (const call of [opened.stored, opened.mounted]) await call('open', { heldSource: true, reopen: true, cellSubset });
    const carried = await opened.mounted('mounted');
    assert.deepEqual(carried.results.map(result => [result.id, result.made]), [[opened.request.id, true]], 'the result stays open under the new reading');
    assert.deepEqual(carried.obsKeys, (await opened.stored('getDatasetMetadata')).obs_fields.map(field => field.key));
    await sameAnswers(t, opened, { n: carried.probes.nObs });
  }
});

test('a mount names the whole set: the reader applies the difference, the file\'s keys keep their order and the mounted ones follow', async t => {
  storage(t);
  const twins = describeTwins({ n: N });
  const call = worker(t);
  await call('open', { source: pickedFolder(twins.base, 'computed.zarr') });
  const before = await call('probeMapping', { counts: false });
  const of = (slot, keys) => keys.map(key => ({ slot, key, modality: null }));
  // Two results, one element each of the first and three of the second.
  const first = await compute(call, twins, { method: 'first', keep: element => element.key === 'X_umap' });
  const second = await compute(call, twins, { method: 'second', keep: element => ['leiden', 'X_zpca', 'neighbors_graph'].includes(element.key) });
  const one = await call('mount', [first]);
  assert.deepEqual([one.added, one.removed, one.replaced], [of('obsm', ['X_umap']), [], []]);
  const two = await call('mount', [first, second]);
  assert.deepEqual([two.added, two.removed, two.replaced], [[...of('obs', ['leiden']), ...of('obsm', ['X_zpca']), ...of('obsp', ['neighbors_graph'])], [], []]);
  assert.equal(two.generation, one.generation + 1);
  assert.deepEqual(two.obsKeys, ['batch', 'depth', 'leiden'], 'the file\'s columns, then the mounted one');
  assert.deepEqual(two.probes.obsm.map(item => item.key), [...before.obsm.map(item => item.key), 'X_umap', 'X_zpca'], 'the file\'s arrays keep their places');
  // The same set again changes nothing.
  const again = await call('mount', [first, second]);
  assert.deepEqual([again.added, again.removed, again.replaced], [[], [], []]);
  // The set in another order lists the mounted keys in that order.
  const reordered = await call('mount', [second, first]);
  assert.deepEqual(reordered.probes.obsm.map(item => item.key).slice(-2), ['X_zpca', 'X_umap']);
  // Another result under a mounted key replaces it; an element left out of the request leaves.
  const other = await compute(call, { ...twins, elements: twins.elements.map(element => (element.key === 'X_umap' ? { ...element, array: { ...element.array, values: element.array.values.map(value => -value) } } : element)) }, { method: 'other', keep: element => element.key === 'X_umap' });
  const replaced = await call('mount', [{ ...second, elements: second.elements.filter(element => element.key !== 'neighbors_graph') }, other]);
  assert.deepEqual([replaced.added, replaced.removed, replaced.replaced], [[], of('obsp', ['neighbors_graph']), of('obsm', ['X_umap'])]);
  assert.equal(await call('hasConnectivities', 'neighbors_graph'), false);
  const negated = await call('readObsmColumns', 'X_umap', [0]);
  const original = twins.elements.find(element => element.key === 'X_umap').array.values;
  assert.deepEqual(Array.from(negated.subarray(0, 4)), [0, 1, 2, 3].map(row => -original[row * 2]), 'the values under the key are the new result\'s');
  // Nothing mounted: the dataset as the file holds it.
  const none = await call('mount', []);
  assert.equal(none.removed.length, 3);
  assert.deepEqual([none.probes.obsm, none.probes.obsp, none.probes.varColumns], [before.obsm, before.obsp, before.varColumns]);
  assert.deepEqual(none.results, []);

  // Refused whole, before anything changes: a key the file has, a key two results name, an unknown slot.
  const file = { ...first, elements: [{ slot: 'obs', key: 'batch', modality: null, about: {} }] };
  await assert.rejects(call('mount', [file]), /obs\['batch'\] is part of the dataset as stored/);
  await assert.rejects(call('mount', [first, { ...other, id: other.id }]), /obsm\['X_umap'\] is named by two results/);
  await assert.rejects(call('mount', [{ ...first, elements: [{ slot: 'layers', key: 'x', about: {} }] }]), /mounted in one of obs, obsm, obsp, var, varm, uns/);
  await assert.rejects(call('mount', [{ ...first, scope: { digest: 'f'.repeat(16) } }]), /cells of the scope f{16} are not known here/);
  assert.deepEqual((await call('mounted')).results, [], 'a refused mount changed nothing');
});

test('the reader holds the cells of a scope while a mounted element is of it, and a mount, a read and a save find them again once it let them go', async t => {
  storage(t);
  const twins = describeTwins({ n: N, order: 'priority', scope: twoThirds(N) });
  const call = worker(t);
  await call('open', { source: pickedFolder(twins.base, 'computed.zarr') });
  /** What the working set counts of scopes: the reader's (cells and placements of mounted elements) and the store's (told, not yet kept with a result). */
  const counted = () => {
    const parts = Object.entries(memoryReport().workingSet);
    const sum = name => parts.filter(([part]) => part.startsWith(name)).reduce((bytes, [, held]) => bytes + held, 0);
    return { reader: sum('computed maps'), store: sum('computed scopes') };
  };
  const latent = async scope => {
    const target = sharedTarget('f32', twins.scope.length * 2, 2);
    await call('fillObsmRows', 'X_draw', { scope, target: target.handoff });
    return target.filled();
  };
  assert.deepEqual(counted(), { reader: 0, store: 0 });

  // Named for a run: the store keeps the cells until a result of the scope is written; the reader holds none.
  const { digest } = await call('defineScope', twins.scope);
  assert.equal(digest, cellSetDigest(N, twins.scope));
  const told = counted();
  assert.ok(told.store > 0 && told.reader === 0, 'told to the store, not held by the reader');
  const rows = await latent(digest);
  assert.equal(counted().reader, 0, 'a read holds the cells only while it runs');

  // The first result of the scope is written: the catalog keeps the cells from then on.
  const request = await compute(call, twins);
  assert.deepEqual(counted(), { reader: 0, store: 0 });

  // Mounted by the digest alone: the reader finds the cells and holds them, with the placements made of them.
  const named = { ...request, scope: { digest } };
  await call('mount', [named]);
  const codes = await call('getObsField', 'leiden');
  assert.ok(counted().reader > twins.scope.byteLength, `the scope's ${twins.scope.byteLength} bytes of cells are counted, and the placement of its elements on the file's rows`);
  // A second result of the same scope shares them; they stay while either is mounted.
  const second = await compute(call, twins, { method: 'second', keep: element => element.key === 'X_umap' });
  await call('mount', [{ ...named, elements: named.elements.filter(element => element.key !== 'X_umap') }, { ...second, scope: { digest } }]);
  await call('mount', [{ ...second, scope: { digest } }]);
  assert.ok(counted().reader >= twins.scope.byteLength, 'held while one mounted element is of the scope');

  // The last element of the scope leaves: its cells and placements go.
  await call('mount', []);
  assert.deepEqual(counted(), { reader: 0, store: 0 });
  // A save, a computation's read and a later mount still find the scope.
  assert.deepEqual(await call('scopeCells', digest), twins.scope);
  assert.deepEqual(await latent(digest), rows);
  assert.equal(counted().reader, 0);
  await call('mount', [named]);
  assert.deepEqual(await call('getObsField', 'leiden'), codes);
  assert.deepEqual(await call('scopeCells', digest), twins.scope, 'the cells held for a mounted element are answered as a copy');
  assert.deepEqual(await call('scopeCells', digest), twins.scope);

  // An opening read again with other cells takes the mount over with its scope; closing lets everything go.
  await call('open', { heldSource: true, reopen: true, cellSubset: { mode: 'subsample', method: 'uniform', k: 60, seed: 3 } });
  assert.ok(counted().reader >= twins.scope.byteLength, 'the scope of a mount taken over is held and counted');
  await call('mount', []);
  assert.deepEqual(counted(), { reader: 0, store: 0 });
  assert.equal(await call('scopeCells', 'f'.repeat(16)), null, 'a scope nothing was told of is not known');
});

test('a result whose values are not here stands in from what is said of it, refuses its value reads, and reads as stored once it is made', async t => {
  const disk = storage(t);
  // Enough cells for the result to be a file of its own (a smaller one is kept with its record).
  const cells = 40_000;
  const twins = describeTwins({ n: cells, order: 'priority' });
  const stored = worker(t);
  const mounted = worker(t);
  await stored('open', { source: pickedFolder(twins.stored, 'stored.zarr') });
  await mounted('open', { source: pickedFolder(twins.base, 'computed.zarr') });
  // What a session carries of a result it does not hold: its id and what its record says of each element.
  const elsewhere = worker(t);
  await elsewhere('open', { source: pickedFolder(twins.base, 'computed.zarr') });
  const request = await compute(elsewhere, twins);
  const record = (await elsewhere('computedClaim', request.id)).record;
  await elsewhere('close');
  assert.deepEqual(await removeComputedResults([`result:${record.path}`], disk.environment), { removed: 1, held: 0 });

  const standing = await mounted('mount', [request]);
  assert.deepEqual(standing.results.map(({ made, reason, bytes, path: at }) => ({ made, reason, bytes, path: at })), [{ made: false, reason: 'never', bytes: 0, path: null }]);
  assert.deepEqual(standing.added, twins.refs, 'it is part of the dataset all the same');
  // What needs no value answers as the stored twin: the keys, each field's kind and categories, the probes, the metadata.
  for (const [method, ...args] of [
    ['probeMapping', { counts: false }], ['getDatasetMetadata'], ['getObsFieldKind', 'leiden'], ['getObsFieldInfo', 'leiden'],
    ['getObsFieldKind', 'pseudotime'], ['getObsFieldKind', 'n_neighbors'], ['getObsFieldKind', 'is_root'], ['hasConnectivities', 'neighbors_graph'],
  ]) {
    assert.deepEqual(await mounted(method, ...args), await stored(method, ...args), method);
  }
  assert.deepEqual((await mounted('getObsFieldInfo', 'leiden')).categories, [...CLUSTERS]);
  // A read of its values refuses, naming the result and the element.
  const refusal = (method, ...args) => mounted(method, ...args).then(() => assert.fail(`${method} answered`), error => error);
  for (const [slot, key, method, ...args] of [
    ['obs', 'leiden', 'getObsField', 'leiden'], ['obs', 'pseudotime', 'getObsField', 'pseudotime'], ['obsm', 'X_umap', 'readEmbedding', 'X_umap', [0, 1], true],
    ['obsm', 'X_zpca', 'readObsmColumns', 'X_zpca', [0]], ['obsp', 'neighbors_graph', 'getConnectivityEdges', 'neighbors_graph'],
    ['obsp', 'neighbors_graph', 'getConnectivityRows', 'neighbors_graph', Uint32Array.of(2)], ['var', 'z_variable', 'readVarFlags', 'X', 'z_variable'],
  ]) {
    const error = await refusal(method, ...args);
    assert.equal(error.code, COMPUTED_NOT_MADE, `${method}: ${error.message}`);
    assert.deepEqual(error.details, { id: request.id, slot, key }, method);
  }
  // A copy is refused before a byte is read; it is written once the element is left out of it.
  const uncopied = await refusal('readCopyTarget', ['leiden']);
  assert.equal(uncopied.code, COMPUTED_NOT_MADE, uncopied.message);

  // Made (here, by writing it again) and mounted again: the same keys, now with their values.
  await compute(mounted, twins);
  const made = await mounted('mount', [request]);
  assert.deepEqual([made.added, made.removed, made.replaced], [[], [], twins.refs], 'every element is now another node under its key');
  assert.ok(made.results[0].made);
  await sameAnswers(t, { stored, mounted }, { n: cells });

  // Written by other code since: it stands in again once it left the mount and is mounted anew.
  await mounted('mount', []);
  await keptCatalog(disk.environment).update(made.results[0].path, kept => ({ ...kept, format: 'other-layout' }));
  assert.deepEqual((await mounted('mount', [request])).results.map(result => [result.made, result.reason]), [[false, 'other-code']]);
  // Made again, and a page of it damaged: the read that meets it refuses, and it stands in from then on.
  const again = await compute(mounted, twins);
  await mounted('mount', []);
  const file = path.join(disk.root, (await mounted('computedClaim', again.id)).record.path);
  const fd = openSync(file, 'r+');
  writeSync(fd, Uint8Array.of(0xff, 0xff, 0xff), 0, 3, 20);
  closeSync(fd);
  assert.ok((await mounted('mount', [request])).results[0].made, 'a page is checked when it is read, not when its result is mounted');
  // The result's first page holds the first array laid in its file: the clustering's codes.
  const damaged = await refusal('getObsField', 'leiden');
  assert.equal(damaged.code, COMPUTED_NOT_MADE, damaged.message);
  assert.equal(damaged.details.id, request.id);
  const after = await mounted('mounted');
  assert.deepEqual(after.results.map(result => [result.made, result.reason]), [[false, 'damaged']]);
  const standingIn = await refusal('readObsmColumns', 'X_umap', [0, 1]);
  assert.equal(standingIn.code, COMPUTED_NOT_MADE, `every element of it stands in: ${standingIn.message}`);
  assert.deepEqual(await mounted('getObsFieldInfo', 'leiden'), await stored('getObsFieldInfo', 'leiden'));
  // And made once more.
  await compute(mounted, twins);
  assert.ok((await mounted('mount', [request])).results[0].made);
  assert.deepEqual(await mounted('getObsField', 'leiden'), await stored('getObsField', 'leiden'));
});

test('the copy of a dataset with mounted elements is the copy of its stored twin', async t => {
  const disk = storage(t);
  for (const described of [{ n: N, order: 'priority' }, { n: N, scope: twoThirds(N) }]) {
    const twins = describeTwins(described);
    const stored = await openReader(twins.stored, { name: 'stored.zarr' });
    const base = await openReader(twins.base, { name: 'computed.zarr' });
    t.after(() => stored.reader.close());
    t.after(() => base.reader.close());
    const store = createComputedStore({ identity: { kind: 'file', name: `twin-${described.order ?? 'scope'}.zarr`, size: 1, lastModified: 1 }, opening: 'copy', environment: disk.environment, betweenPieces: async () => {} });
    t.after(() => store.close());
    base.reader.computed = store;
    const request = await compute(Object.assign((method, ...args) => store[{ computedClaim: 'claim', computedPut: 'put', computedFinish: 'finish' }[method]](...args), {}), twins);
    await base.reader.mount([request]);
    // The stored root holds each element on the file's rows, as the twin stores it.
    await compareCopy(stored.reader.storedRoot(), base.reader.storedRoot());
    const [fromStored, fromMounted] = [await copyToMemory(stored.reader.storedRoot()), await copyToMemory(base.reader.storedRoot())];
    const [expected, actual] = [await openCopy(fromStored.bytes), await openCopy(fromMounted.bytes)];
    t.after(() => expected.root.close?.());
    t.after(() => actual.root.close?.());
    const compared = await compareCopy(expected.root, actual.root);
    assert.ok(compared.arrays > 20, `${compared.arrays} arrays compared`);
    // An element the plan does not write is left out, with nothing else moved.
    const without = base.reader.storedRoot({ without: [{ slot: 'obsm', key: 'X_umap' }, { slot: 'obs', key: 'leiden' }] });
    assert.deepEqual(without.get('obsm').keys(), ['X_draw', 'X_zpca']);
    assert.ok(!without.get('obs').has('leiden') && without.get('obs').has('pseudotime'));
    await base.reader.mount([]);
    await compareCopy(base.root, base.reader.storedRoot());
  }
});

/** The smoke fixture (a Cellucid-ready file of 120 cells) open in a client over a worker of its own. */
async function openClient(t) {
  const client = new AnnDataReaderClient();
  t.after(() => client.close());
  await client.open({ file: new File([readFileSync(new URL('./browser/fixtures/current-ui-smoke.h5ad', import.meta.url))], 'smoke.h5ad', { lastModified: 1_700_000_000_000 }) });
  return client;
}

/** One result of `elements` stored through `client`, and the request that mounts it. */
async function computeWith(client, method, elements) {
  const recipe = { method, params: {}, inputs: [], scope: { cells: null, n: client.nObs }, seed: 0, keys: {} };
  const id = await idOf(recipe);
  const claim = await client.computedClaim(id);
  let stored = claim.record?.elements;
  if (stored === undefined) {
    stored = [];
    for (const element of elements) stored.push(await client.computedPut(claim.write, element));
    await client.computedFinish(claim.write, { recipe, method });
  }
  return { id, scope: { digest: null }, elements: stored.map(({ slot, key, modality, about }) => ({ slot, key, modality, about })) };
}

const clustering = n => ({ slot: 'obs', key: 'leiden', role: 'final', column: { kind: 'categorical', codes: Int32Array.from({ length: n }, (_, i) => i % 4), categories: ['a', 'b', 'c', 'd'], ordered: false } });
const embedding = (n, key, scale = 1) => ({ slot: 'obsm', key, role: 'final', array: { values: Float32Array.from({ length: n * 2 }, (_, i) => Math.sin(i) * scale), shape: [n, 2] } });

test('a categorical says how many categories it has before it is read, the same stored in the file and computed', async t => {
  storage(t);
  const twins = describeTwins({ n: N });
  const open = async (tree, name) => {
    const client = new AnnDataReaderClient();
    t.after(() => client.close());
    await client.open(pickedFolder(tree, name));
    const adapter = new BaseAnnDataAdapter(client);
    await adapter.initialize();
    return { client, adapter };
  };
  const stored = await open(twins.stored, 'stored.zarr');
  const computed = await open(twins.base, 'computed.zarr');
  await computed.adapter.mount([await computeWith(computed.client, 'twin', twins.elements)]);
  /** What the field list says of the clusters, the place the reader lists them at left out. */
  const listed = ({ adapter }) => {
    const { fieldIndex: _place, outlierQuantilesPath: _route, ...field } = checkObsFields(adapter.getObsFields()).fields.find(one => one.key === 'leiden');
    return field;
  };
  const said = ({ adapter }) => adapter.getMetadata().obs_fields.find(field => field.key === 'leiden').n_categories;
  // Before either is read: no category is known, and how many there are is.
  assert.deepEqual(listed(stored), { key: 'leiden', kind: 'category', categories: null, categoryCount: CLUSTERS.length, codesDtype: null, codesMissingValue: null, palette: null, discovered: false });
  assert.deepEqual(listed(computed), listed(stored), 'a computed categorical is listed as the stored one');
  assert.deepEqual([said(stored), said(computed)], [CLUSTERS.length, CLUSTERS.length]);
  // Read, each lists its categories, as many as it said.
  for (const twin of [stored, computed]) {
    assert.deepEqual((await twin.adapter.getObsFieldData('leiden')).categories, [...CLUSTERS]);
    assert.deepEqual([listed(twin).categories, listed(twin).categoryCount], [[...CLUSTERS], CLUSTERS.length]);
  }
});

test('a read of a result that is not made has it made and is asked once more: no caller of the reader knows a result can be missing', async t => {
  const disk = storage(t);
  const client = await openClient(t);
  const n = client.nObs;
  const request = await computeWith(client, 'leiden', [clustering(n)]);
  const values = await client.mount([request]).then(() => client.getObsField('leiden'));
  assert.deepEqual(client.obsKeys, ['cell_type', 'score', 'leiden']);
  // Removed from this browser (for room, by a person): it stands in when it is mounted next.
  await client.mount([]);
  assert.deepEqual(client.obsKeys, ['cell_type', 'score']);
  const kept = (await keptCatalog(disk.environment).list()).find(record => record.id === request.id);
  assert.deepEqual(await removeComputedResults([`result:${kept.path}`], disk.environment), { removed: 1, held: 0 });
  assert.deepEqual((await client.mount([request])).results.map(result => result.made), [false]);

  // Nobody to make it: the refusal reaches the caller, by its code.
  const refused = await client.getObsField('leiden').then(() => null, error => error);
  assert.equal(refused?.code, COMPUTED_NOT_MADE);
  // A handler that does not make it is asked once, and the call is sent once more, no more.
  const asked = [];
  client.setNotMadeHandler(async (missing, options) => {
    asked.push([missing, options.signal ?? null]);
  });
  assert.equal((await client.getObsField('leiden').then(() => null, error => error))?.code, COMPUTED_NOT_MADE);
  assert.deepEqual(asked, [[{ id: request.id, slot: 'obs', key: 'leiden' }, null]]);
  // The page's handler makes the result and mounts again; the call that met the refusal is then answered.
  let made = 0;
  client.setNotMadeHandler(async missing => {
    made++;
    assert.equal(missing.id, request.id);
    await computeWith(client, 'leiden', [clustering(n)]);
    await client.mount([request]);
  });
  const answered = await client.getObsField('leiden');
  assert.deepEqual(answered, values);
  assert.equal(made, 1);
  await client.getObsField('leiden');
  assert.equal(made, 1, 'made once: later reads find it');

  // A reader ended while its dataset was not shown comes back with what was mounted.
  client.suspend();
  assert.deepEqual(await client.getObsField('leiden'), values);
  assert.deepEqual(client.obsKeys, ['cell_type', 'score', 'leiden']);

  // The tab refers to the results its history names: nothing is removed under an open dataset.
  assert.equal(await client.computedRefer({ kind: 'tab' }, [request.id]), 0);
  const holders = await keptCatalog(disk.environment).holders();
  assert.deepEqual(holders.map(holder => [holder.kind, holder.ids, typeof holder.lock]), [['tab', [request.id], 'string']]);
  assert.ok(disk.environment.navigator.locks.held.has(holders[0].lock), 'the tab holds the lock its holder names');
});

test('the page\'s side of a mount: the catalog, the fields and the layouts follow, and a stored element keeps its place', async t => {
  storage(t);
  const client = await openClient(t);
  const adapter = new BaseAnnDataAdapter(client);
  await adapter.initialize();
  const n = client.nObs;
  const before = adapter.getMappingCandidates();
  const fieldsBefore = adapter.getMetadata().obs_fields;
  const stored = adapter._obsFieldsMetadata[0];
  const first = await computeWith(client, 'umap', [embedding(n, 'X_new'), clustering(n)]);
  const second = await computeWith(client, 'tsne', [embedding(n, 'X_other', 2)]);

  const { snapshot, changed } = await adapter.mount([second, first]);
  assert.equal(snapshot.results.length, 2);
  assert.deepEqual(changed, {
    fields: { added: ['leiden'], removed: [], replaced: [] },
    obsm: { added: ['X_other', 'X_new'], removed: [], replaced: [] },
    obsp: { added: [], removed: [], replaced: [] },
    var: { added: [], removed: [], replaced: [] },
    uns: { added: [], removed: [], replaced: [] },
  });
  const candidates = adapter.getMappingCandidates();
  assert.deepEqual(candidates.obsm.map(item => item.key), [...before.obsm.map(item => item.key), 'X_other', 'X_new'], 'the file\'s arrays keep their positions');
  assert.deepEqual(candidates.defaults.embeddings.defaults, before.defaults.embeddings.defaults, 'the embedding each dimension opens with is the opening\'s');
  assert.deepEqual(adapter.getMetadata().obs_fields.map(field => [field.key, field.kind]), [...fieldsBefore.map(field => [field.key, field.kind]), ['leiden', 'category']]);
  assert.equal(adapter._obsFieldsMetadata[0], stored, 'a stored field is the same field, with what was loaded of it');
  assert.equal(adapter.getMetadata().stats.n_obs_fields, fieldsBefore.length + 1);

  // The layouts: bound to their arrays by key, read at the array's position now.
  const pathOf = of => provenance => {
    const index = obsmIndexOf(of, provenance.key);
    return index < 0 ? null : mappingEmbeddingPath(index, [...provenance.columns]);
  };
  const manager = new DimensionManager();
  manager.registerLayouts([{ layoutKey: 'opening', dimension: 2, label: 'X_umap_2d', path: pathOf(candidates)({ key: 'X_umap_2d', columns: [0, 1] }), provenance: { key: 'X_umap_2d', columns: [0, 1] }, origin: 'identity' }]);
  manager.setRepresentations(['opening'], new Map([[2, 'opening']]));
  manager.setLayoutProvider(createMappingLayoutProvider(candidates));
  const layoutNew = manager.resolveRepresentation({ key: 'X_new', columns: [0, 1] });
  const layoutOther = manager.resolveRepresentation({ key: 'X_other', columns: [0, 1] });
  assert.equal(manager.getLayout(layoutNew).path, `obsm/${before.obsm.length + 1}/0-1`);
  assert.equal(manager.getLayout(layoutNew).origin, 'mapping', 'a computed embedding is a layout of the mapping, as a stored one');

  // The first result's embedding leaves a view showing it: refused before anything changes.
  manager.setViewLayout('view-1', layoutOther);
  const afterDrop = await adapter.mount([first]);
  assert.deepEqual(afterDrop.changed.obsm, { added: [], removed: ['X_other'], replaced: [] });
  const dropped = { provider: createMappingLayoutProvider(adapter.getMappingCandidates()), pathOf: pathOf(adapter.getMappingCandidates()), dropped: afterDrop.changed.obsm.removed, replaced: afterDrop.changed.obsm.replaced };
  assert.throws(() => manager.rebind(dropped), /plots obsm\['X_other'\], which is no longer part of the dataset, and is still shown by view "view-1"/);
  assert.equal(manager.getLayout(layoutNew).path, `obsm/${before.obsm.length + 1}/0-1`, 'nothing moved');
  // Once the view is off it, the layout goes and the one after it takes its array's new position.
  manager.setViewLayout('view-1', 'opening');
  assert.deepEqual(manager.rebind(dropped), { moved: [layoutNew], reread: [], unregistered: [layoutOther] });
  assert.equal(manager.getLayout(layoutNew).path, `obsm/${before.obsm.length}/0-1`);
  assert.equal(manager.hasLayout(layoutOther), false);
  assert.equal(manager.getLayout('opening').path, pathOf(before)({ key: 'X_umap_2d', columns: [0, 1] }), 'a stored array\'s layout never moves');
  assert.equal(manager.resolveRepresentation({ key: 'X_new', columns: [0, 1] }), layoutNew, 'the provider installed with the rebind resolves the same layout');

  // Another result under the key: the layout stays registered, and its positions are read again.
  const replacing = await computeWith(client, 'umap-2', [embedding(n, 'X_new', -1)]);
  const afterReplace = await adapter.mount([{ ...first, elements: first.elements.filter(element => element.key !== 'X_new') }, replacing]);
  assert.deepEqual(afterReplace.changed.obsm, { added: [], removed: [], replaced: ['X_new'] });
  const rebound = manager.rebind({ provider: createMappingLayoutProvider(adapter.getMappingCandidates()), pathOf: pathOf(adapter.getMappingCandidates()), dropped: [], replaced: ['X_new'] });
  assert.deepEqual(rebound, { moved: [], reread: [layoutNew], unregistered: [] });

  // Nothing mounted: the catalog and the fields as the file gives them.
  const none = await adapter.mount([]);
  assert.deepEqual(none.changed.fields, { added: [], removed: ['leiden'], replaced: [] });
  assert.deepEqual(adapter.getMappingCandidates().obsm, before.obsm);
  assert.deepEqual(adapter.getMetadata().obs_fields, fieldsBefore);
  assert.equal(adapter._obsFieldsMetadata[0], stored);
});

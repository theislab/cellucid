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
import { holdSender } from '../assets/js/numerics/engine/handoff.js';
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
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { MUDATA_ZARR_FORMAT, muDataView } from '../assets/js/data/anndata/views/mudata.js';
import { ZARR_FORMAT } from '../assets/js/data/anndata/elements.js';
import { isGroup } from '../assets/js/formats/store.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import { openReader, openStore } from './helpers/anndata-store.mjs';
import { CLUSTERS, GENES, describeTwins, pickedFolder } from './helpers/mounted-twins.mjs';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import { target } from './helpers/compute-reads.mjs';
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
  const claim = await call('computedClaim', id, resultCode(method));
  let elements;
  if (claim.record !== undefined) elements = claim.record.elements;
  else {
    elements = [];
    for (const element of twins.elements.filter(keep)) elements.push(await call('computedPut', claim.write, structuredClone(element)));
    await call('computedFinish', claim.write, { recipe, method });
  }
  return { id, code: resultCode(method), scope: scopeOf(twins), elements: elements.map(({ slot, key, modality, form, about }) => ({ slot, key, modality, form, about })) };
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

/**
 * The scopes a computation's reads are asked for: every cell, three cells in four of the file's, and the scope of the
 * twins that leave cells out with some of its cells (a computed element is read on its result's own rows when its
 * result holds every cell of the scope, `compute-reads.js` `elementRows`, and as presented otherwise).
 */
const readScopes = () => [null, Uint32Array.from({ length: N }, (_, i) => i).filter(i => i % 4 !== 2), twoThirds(N), twoThirds(N).filter(i => i % 5 !== 0)];

/** A graph among a scope's cells, filled as a computation asks for it: its rows, each row's entries by partner. */
async function filledGraph(call, cells) {
  const scope = await call('defineScope', cells);
  const readAhead = await call('graphReadAhead');
  const shape = await call('graphShape', 'neighbors_graph', { scope: scope.digest, readAhead });
  const targets = { indptr: target('i32', shape.n + 1), indices: target('i32', shape.nnzBound), data: target('f32', shape.nnzBound) };
  const answer = await call('fillGraph', 'neighbors_graph', { scope: scope.digest, targets: Object.fromEntries(Object.entries(targets).map(([name, target]) => [name, target.handoff])), readAhead });
  const [indptr, indices, data] = await Promise.all([targets.indptr.taken(), targets.indices.taken(), targets.data.taken()]);
  return { n: shape.n, float32: shape.float32, answer, indptr, indices: indices.slice(0, answer.nnz), data: data.slice(0, answer.nnz) };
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
  computedSpill: 'writes a run\'s scratch to the computed store, which is no element of the dataset',
  computedStreamSpill: 'reads a run\'s scratch back from the computed store, which is no element of the dataset',
  computedDropSpill: 'lets a run\'s scratch go, which is no element of the dataset',
  computedRecord: 'asks the computed store whether a result is kept, and reads no element',
  readTissue: 'reads the scale factors and the sizes of the images the file keeps in `uns[\'spatial\']`, which no result writes',
  readTissueImage: 'reads an image the file keeps in `uns[\'spatial\']`, which no result writes',
  measureLinkAtRest: 'times a host\'s answers to a few bytes of a stored matrix, for a price',
  storedReadBytes: 'prices what reads of the file\'s own elements fetch from its store; a plan asks it of no computed element',
  computedRefer: 'records who refers to results',
  graphReadAhead: 'judges the link, and reads no element',
  askForMissing: 'asks the file\'s store again for the parts it lacked, which a computed element has none of',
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
  namedTotalsAgree: 'asks a column the file stores and a matrix; no computed column is a total by its name',
  getMatrixCellSubset: 'reads cells\' genes',
  deliverColumns: 'delivers genes over a route',
  deliverCellSubset: 'delivers cells\' genes over a route',
  releaseObsField: 'lets a field\'s values go',
  readStoredOutlierQuantiles: 'reads quantiles the file stores of its own fields',
  storedOutlierQuantilesBytes: 'prices quantiles the file stores of its own fields',
  writeAnnDataCopy: 'writes the stored root, held to its twin by the copy test below',
  writeInPlace: 'writes elements of the stored root into a folder as a copy writes them (anndata-in-place-contract holds it)',
  removeInterruptedRecord: 'removes the record an interrupted save left in the folder, which reads no element (anndata-in-place-contract holds it)',
  // A gene is read the same with elements mounted beside the matrix.
  getMatrixColumn: { calls: () => [['X', 1], ['X', 4]] },
  countedGeneEntries: { calls: () => [['X', [1, 4]]] },
  readVarNames: { calls: ({ axis }) => [[axis, null]] },
  findVarNames: { calls: ({ axis }) => [[axis, [null], ['g1', 'no such gene']]] },
  readObsNames: { calls: ({ n }) => [[null], [[0, Math.min(n, 12)]]] },
  // The twins name their cells `cell-<original position>`.
  findObsNames: { calls: () => [[['cell-0', 'cell-7', 'no such cell']]] },
  probeMapping: { calls: () => [[{ counts: false }], [{ counts: true }]] },
  getDatasetMetadata: { calls: () => [[]] },
  getObsFieldKind: { calls: ({ at }) => obsFields(at).map(key => [key]) },
  getObsFieldInfo: { calls: ({ at }) => obsFields(at).map(key => [key]) },
  sumObsField: 'sums a column the page holds, and reads none',
  getObsField: { calls: ({ n, at }) => obsFields(at).flatMap(key => [[key], [key, [Math.floor(n / 5), Math.floor(n / 2)]]]) },
  // Which obsm columns are fields, with the person's own fields told to the reader.
  setOwnFieldKeys: { calls: ({ at }) => [[[]], [[`${at('X_zpca')}[1]`, 'mine']], [[]]] },
  subsampleRepresentation: { calls: ({ at }) => [[at('leiden')], ['batch']] },
  readEmbedding: { calls: ({ n, at }) => [[at('X_umap'), [0, 1], true], [at('X_umap'), [1, 0], false], [at('X_zpca'), [0, 2, 3], true], [at('X_umap'), [0, 1], true, [3, Math.floor(n / 3)]]] },
  readVectorField: { calls: ({ at }) => [[at('X_zpca'), [0, 1], { key: at('X_umap'), columns: [0, 1] }, true]] },
  readCellOrderDigest: { calls: ({ at }) => [[at('X_umap'), [0, 1]], [at('X_zpca'), [1, 2]]] },
  readObsmColumns: { calls: ({ n, at }) => [[at('X_zpca'), [1, 3]], [at('X_umap'), [0], [2, Math.floor(n / 2)]], [at('X_zpca'), [0, 1, 2, 3], null, Uint32Array.of(1, 5, n - 1)]] },
  describeLatentOutliers: { calls: ({ at }) => [[at('X_zpca'), 4]], as: ({ storedBytes: _stored, ...rest }) => rest },
  latentOutlierQuantiles: { calls: () => [['X_zpca', 4, [{ key: 'batch', codes: null }], 3]], skip: 'asked with a field\'s codes, which the adapter test passes' },
  readVarFlags: { calls: ({ axis }) => [[axis, 'z_variable']] },
  readVarColumn: { calls: ({ axis }) => [[axis, 'z_variable']] },
  readCopyTarget: { calls: ({ at }) => [[['leiden', 'pseudotime', 'n_neighbors', 'is_root', 'batch'].map(at)]] },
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
    async run(call, { at }) {
      const filled = [];
      for (const cells of readScopes()) {
        const scope = await call('defineScope', cells);
        for (const [key, columns, width] of [[at('X_zpca'), null, 4], [at('X_umap'), [1, 2], 1]]) {
          const given = target('f32', scope.n * width, width);
          filled.push({ answer: await call('fillObsmRows', key, { scope: scope.digest, columns, target: given.handoff }), values: await given.taken() });
        }
      }
      return filled;
    },
  },
  graphShape: { calls: () => [['neighbors_graph', { scope: null, readAhead: 0 }]], as: ({ n, float32 }) => ({ n, float32 }) },
  fillGraph: {
    async run(call) {
      const filled = [];
      for (const cells of readScopes()) filled.push(await filledGraph(call, cells));
      return filled;
    },
  },
  readUns: { calls: ({ own }) => [['zneighbors'], [['zneighbors', 'params']], ['absent'], ['zroot'], ['zwaypoints'], ['zz_pairs']].map(args => (own === null ? args : [...args, { modality: own }])) },
  // A record of uns that is no graph of groups is read as one, with why it is none; paga-record-contract holds a graph's twins.
  // A computed one names the cells it was computed on (its scope), which a stored one does not know: all else is alike.
  readPaga: {
    calls: ({ own }) => [['zneighbors'], ['absent']].map(args => (own === null ? args : [...args, { modality: own }])),
    as: read => (read === null ? null : { ...read, cells: undefined }),
  },
  listAbstractions: { calls: () => [[]] },
  // A computed column of the cells at a scope's cells, as its codes or its numbers; a computed gene column's flags,
  // how many genes it marks, and the gene families of the genes it is beside.
  fillObsValues: {
    async run(call, { at }) {
      const filled = [];
      for (const cells of readScopes()) {
        const scope = await call('defineScope', cells);
        for (const [key, as, type] of [[at('leiden'), 'codes', 'i32'], ['batch', 'codes', 'i32'], [at('pseudotime'), 'values', 'f32'], [at('n_neighbors'), 'values', 'f64'], [at('is_root'), 'values', 'f32'], ['depth', 'values', 'f64']]) {
          const given = target(type, scope.n);
          filled.push({ key, answer: await call('fillObsValues', key, { scope: scope.digest, as, target: given.handoff }), values: await given.taken() });
        }
      }
      return filled;
    },
  },
  fillVarFlags: {
    async run(call, { axis, genes: of }) {
      const genes = (await call('readVarNames', axis, null)).index.length;
      const given = target('u8', genes);
      return { answer: await call('fillVarFlags', 'z_variable', { ...of, target: given.handoff }), values: await given.taken() };
    },
  },
  varFlagCount: { calls: ({ genes }) => [['z_variable', genes]] },
  // A computed decomposition's loadings, whole: a row a gene of the axis they are beside.
  fillVarmRows: {
    async run(call, { axis, genes: of }) {
      const genes = (await call('readVarNames', axis, null)).index.length;
      const given = target('f64', genes * 2, 2);
      return { answer: await call('fillVarmRows', 'zPCs', { ...of, target: given.handoff }), values: await given.taken() };
    },
  },
  fillGeneFamilies: {
    async run(call, { axis, genes: of }) {
      const genes = (await call('readVarNames', axis, null)).index.length;
      const given = target('u8', genes);
      return { answer: await call('fillGeneFamilies', { ...of, patterns: [{ family: 'g', source: '1', flags: '' }], target: given.handoff }), values: await given.taken() };
    },
  },
  modalityCells: 'answers the cells a modality measured, which are no element',
  cellBarcodes: 'answers the barcode in each cell\'s name, which are no element (compute-library-inputs-contract finds samples by them)',
  readDroplets: 'reads a file of raw droplets a person brought, never the open dataset (compute-library-inputs-contract holds it to what the file was made of)',
  // The matrix pass (`reader/matrix-pass.js`) reads an expression matrix, which a computation never mounts.
  matrixPassFacts: 'prices a pass over an expression matrix, which is never mounted',
  matrixPassMajors: 'plans a pass over an expression matrix, which is never mounted',
  fillPassOrder: 'orders a pass over an expression matrix by its scope, which reads no element',
  heldPassWithin: 'bounds or lets go of a matrix pass held for a run, which is no element of the dataset',
  streamMatrix: 'reads an expression matrix into a stream, which is never mounted (compute-reads-contract holds it to scipy\'s)',
  streamFree: 'frees the slots of a stream, which reads no element',
  streamKept: 'says which blocks of a stream the run keeps, so that they are read no more, which reads no element',
  streamLanded: 'says which blocks of a stream reached the gang, which reads no element',
  storedKeys: 'answers the keys the file stores, which a mounted element is never among (compute-reads-contract holds them to anndata\'s)',
  storedElementFits: 'answers what an element the file stores is, which a mounted element is never among (paga-record-contract holds it)',
  storedRoot: 'answers the root the file stores, which a mounted element is never (paga-record-contract holds it)',
  writtenObsKeys: 'answers what the file\'s own records say Cellucid wrote into it, which a mount never changes (anndata-cellucid-metadata-contract holds it)',
};
const OBS = ['leiden', 'pseudotime', 'n_neighbors', 'is_root', 'batch', 'depth'];
/** Columns of obsm read as fields of the cells (`reader/obsm-fields.js`): an array's, and a frame's by name. */
const OBSM_COLUMNS = [['X_zpca', 2], ['X_umap', 0], ['zfates', 'Beta cells'], ['X_draw', 1]];
/** The keys of the obsm column fields a listing offers, in code-point order (the file lists its own obsm by name, a mount its own after). */
const fieldKeys = listing => listing.fields.map(field => field.key).sort();
/** The obs fields the requests read, by the names the cells are shown them under. */
const obsFields = at => [...OBS.map(at), ...OBSM_COLUMNS.map(([key, column]) => `${at(key)}[${column}]`)];

/**
 * Hold every request of the worker to the twins: the same answer, or the
 * same refusal. `context`: the cells open (`n`) and what the twins say of
 * where their elements are (`contextOf`).
 */
async function sameAnswers(t, { stored, mounted }, context) {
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
    for (const given of entry.calls(context)) {
      const answer = call => call(method, ...structuredClone(given)).then(value => ({ value: entry.as === undefined ? value : entry.as(value) }), error => ({ refused: error.message }));
      const [expected, actual] = [await answer(stored), await answer(mounted)];
      assert.deepEqual(actual, expected, `${method}(${JSON.stringify(given).slice(0, 80)})`);
      assert.ok(method === 'subsampleRepresentation' || method === 'hasConnectivities' || !('refused' in expected) || context.mayRefuse?.(method, given), `${method}(${JSON.stringify(given).slice(0, 80)}) answers for the stored twin: ${expected.refused}`);
    }
  }
}

/**
 * What the requests name of the twins' elements: the name the cells are
 * shown each under (`at`), the modality whose own they are (`own`), the
 * gene axis of the gene-axis ones as a var axis (`axis`: `X`, `raw`,
 * `mod/<name>`) and as a computation's read names it (`genes`).
 */
function contextOf(twins, described, n) {
  const features = described.modalities === true ? described.own ?? 'rna' : null;
  const axis = twins.raw ? 'raw' : features === null ? 'X' : `mod/${features}`;
  return { n, at: twins.at, own: twins.own, axis, genes: { modality: features, axis: twins.raw ? 'raw' : 'var' } };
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
  'a MuData store whose elements are the own of a modality that measured every cell': { n: N, modalities: true, own: 'rna' },
  'a MuData store whose elements are a modality\'s own, and a scope that leaves cells out': { n: N, modalities: true, own: 'rna', scope: twoThirds(N) },
  'a MuData store whose elements are the own of a modality that measured every other cell': { n: N, modalities: true, own: 'prot' },
  'a MuData store whose elements are the own of a modality that measured every other cell, and a scope that leaves cells out': { n: N, modalities: true, own: 'prot', scope: twoThirds(N) },
  'a file whose gene-axis elements are on raw\'s genes': { n: N, raw: true },
  'a file in priority order whose text is pandas\' own strings': { n: N, order: 'priority', scope: twoThirds(N), nullableText: true },
  'a MuData store whose text is pandas\' own strings': { n: N, modalities: true, own: 'prot', scope: twoThirds(N), nullableText: true },
};

for (const [fixture, described] of Object.entries(FIXTURES)) {
  for (const [opening, cellSubset] of Object.entries(OPENINGS)) {
    test(`a mounted element answers every request as its stored twin does: ${fixture}, ${opening}`, async t => {
      storage(t);
      const twins = describeTwins(described);
      const opened = await openTwins(t, twins, { cellSubset });
      assert.deepEqual(opened.snapshot.added, twins.presented);
      assert.deepEqual(fieldKeys(opened.snapshot.obsmFields), fieldKeys(await opened.stored('setOwnFieldKeys', [])), 'the same columns of obsm are fields');
      assert.ok(opened.snapshot.results.every(result => result.made && result.reason === null));
      const n = (await opened.mounted('probeMapping', { counts: false })).nObs;
      await sameAnswers(t, opened, contextOf(twins, described, n));
    });
  }
}

for (const [fixture, described] of Object.entries({
  'a file in priority order': { n: N, order: 'priority', scope: twoThirds(N) },
  'a MuData store whose elements are the own of a modality that measured every other cell': { n: N, modalities: true, own: 'prot', scope: twoThirds(N) },
  'a MuData store whose text is pandas\' own strings': { n: N, modalities: true, own: 'prot', scope: twoThirds(N), nullableText: true },
})) {
  test(`an opening read again with other cells keeps the mount: the cells it adds are outside a scope they were not in (${fixture})`, async t => {
    storage(t);
    // The elements were computed on a third of the cells; the opening grows from a subsample to more cells, then to every cell.
    const twins = describeTwins(described);
    const opened = await openTwins(t, twins, { cellSubset: { mode: 'subsample', method: 'uniform', k: 60, seed: 3 } });
    for (const cellSubset of [{ mode: 'subsample', method: 'uniform', k: 150, seed: 3 }, { mode: 'all' }, { mode: 'subsample', method: 'uniform', k: 40, seed: 9 }]) {
      for (const call of [opened.stored, opened.mounted]) await call('open', { heldSource: true, reopen: true, cellSubset });
      const carried = await opened.mounted('mounted');
      assert.deepEqual(carried.results.map(result => [result.id, result.made]), [[opened.request.id, true]], 'the result stays open under the new reading');
      assert.deepEqual(carried.obsKeys, (await opened.stored('getDatasetMetadata')).obs_fields.map(field => field.key));
      assert.deepEqual(fieldKeys(carried.obsmFields), fieldKeys(await opened.stored('setOwnFieldKeys', [])));
      await sameAnswers(t, opened, contextOf(twins, described, carried.probes.nObs));
    }
  });
}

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
  await assert.rejects(call('mount', [file]), error => error.code === 'stored-key');
  await assert.rejects(call('mount', [first, { ...other, id: other.id }]), { code: 'mount-element-twice' });
  await assert.rejects(call('mount', [{ ...first, elements: [{ slot: 'varp', key: 'x', about: {} }] }]), { code: 'mount-slot' });
  await assert.rejects(call('mount', [{ ...first, scope: { digest: 'f'.repeat(16) } }]), { code: 'scope-cells-unknown' });
  assert.deepEqual((await call('mounted')).results, [], 'a refused mount changed nothing');
});

test('a mount refuses whole, before anything changes, an element that cannot be where it says', async t => {
  storage(t);
  /** A request of one element of a result that stands in (its values are never read): what is said of it is all there is. */
  const standIn = (element, scope = { digest: null }) => ({ id: 'f'.repeat(64), scope, elements: [{ modality: null, ...element }] });
  const refusedAll = async (call, cases) => {
    const before = await call('mounted');
    for (const [request, names] of cases) await assert.rejects(call('mount', [request]), names, JSON.stringify(request.elements[0]));
    assert.deepEqual(await call('mounted'), before, 'a refused mount changed nothing');
  };
  const anndata = worker(t);
  await anndata('open', { source: pickedFolder(describeTwins({ n: N }).base, 'computed.zarr') });
  await refusedAll(anndata, [
    // A name Cellucid or anndata writes for itself, in any letter case.
    [standIn({ slot: 'obs', key: '_INDEX', about: { encoding: 'array', dtype: '<f4', shape: [N] } }), { code: 'frame-index' }],
    [standIn({ slot: 'obs', key: 'cellucid_original_position', about: { encoding: 'array', dtype: '<u4', shape: [N] } }), { code: 'reserved' }],
    [standIn({ slot: 'uns', key: 'Cellucid', about: { encoding: 'dict' } }), { code: 'reserved' }],
    // A gene-axis element of another gene count than its frame's.
    [standIn({ slot: 'var', key: 'z_variable', about: { encoding: 'array', dtype: '|b1', shape: [GENES.length + 1] } }), { code: 'mount-genes-differ' }],
    [standIn({ slot: 'varm', key: 'zPCs', about: { encoding: 'array', dtype: '<f4', shape: [GENES.length - 1, 2] } }), { code: 'mount-genes-differ' }],
    // A modality on a dataset of one feature space, and on a slot no modality holds its own of.
    [standIn({ slot: 'obs', key: 'leiden', modality: 'rna', about: { encoding: 'array', dtype: '<f4', shape: [N] } }), { code: 'mount-modality' }],
  ]);
  const mudata = worker(t);
  await mudata('open', { source: pickedFolder(describeTwins({ n: N, modalities: true, own: 'prot' }).stored, 'stored.zarr') });
  const odd = Uint32Array.of(0, 1, 2);
  await refusedAll(mudata, [
    [standIn({ slot: 'obsp', key: 'graph', modality: 'rna', about: { encoding: 'csr_matrix', dtype: '<f4', shape: [N, N], nnz: 0 } }), { code: 'mount-modality' }],
    // A key the cells are shown a stored modality column under (`prot:leiden`), and one its modality stores.
    [standIn({ slot: 'obs', key: 'leiden', modality: 'prot', about: { encoding: 'array', dtype: '<f4', shape: [N / 2] } }), { code: 'stored-key' }],
    // A modality's gene-axis element of another feature count than the modality's.
    [standIn({ slot: 'var', key: 'marked', modality: 'prot', about: { encoding: 'array', dtype: '|b1', shape: [GENES.length] } }), { code: 'mount-genes-differ' }],
    // A modality's element computed on a cell the modality did not measure (cell 1).
    [standIn({ slot: 'obs', key: 'score', modality: 'prot', about: { encoding: 'array', dtype: '<f4', shape: [odd.length] } }, { digest: cellSetDigest(N, odd), cells: odd }), { code: 'modality-cells-not-measured' }],
  ]);
});

test('a modality\'s element run again under its key is read anew where the cells are shown it', async t => {
  storage(t);
  const twins = describeTwins({ n: N, modalities: true, own: 'prot' });
  const call = worker(t);
  await call('open', { source: pickedFolder(twins.base, 'computed.zarr'), cellSubset: { mode: 'subsample', method: 'uniform', k: 90, seed: 7 } });
  const kept = element => ['leiden', 'X_umap'].includes(element.key);
  await call('mount', [await compute(call, twins, { method: 'first', keep: kept })]);
  // What the reader holds of each between reads: a column's description, an embedding's rows.
  const shown = async () => ({
    categories: (await call('getObsFieldInfo', 'prot:leiden')).categories,
    rows: await call('readEmbedding', 'prot:X_umap', [0, 1], false),
  });
  const before = await shown();
  const renamed = { ...twins, elements: twins.elements.map(element => (element.key === 'leiden' ? { ...element, column: { ...element.column, categories: element.column.categories.map(name => `again ${name}`) } }
    : element.key === 'X_umap' ? { ...element, array: { ...element.array, values: element.array.values.map(value => value * 2) } } : element)) };
  const mounted = await call('mount', [await compute(call, renamed, { method: 'again', keep: kept })]);
  assert.deepEqual(mounted.replaced, [{ slot: 'obs', key: 'prot:leiden', modality: null }, { slot: 'obsm', key: 'prot:X_umap', modality: null }]);
  const after = await shown();
  assert.deepEqual(after.categories, before.categories.map(name => `again ${name}`));
  assert.ok(before.rows !== null && typeof before.rows === 'object');
  assert.notDeepEqual(after.rows, before.rows);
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
    const given = target('f32', twins.scope.length * 2, 2);
    await call('fillObsmRows', 'X_draw', { scope, target: given.handoff });
    return given.taken();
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

test('a computation reads a computed column, latent space and graph on the rows its result was computed on: on a priority-ordered file nothing is placed on the file\'s rows for it', async t => {
  storage(t);
  /** What the reader holds to place its mounted elements: the scopes' cells, the placements and their lookups. */
  const placed = () => Object.entries(memoryReport().workingSet).filter(([part]) => part.startsWith('computed maps')).reduce((bytes, [, held]) => bytes + held, 0);
  for (const scope of [null, twoThirds(N)]) {
    for (const [key, fill] of [
      ['pseudotime', (call, read) => call('fillObsValues', 'pseudotime', { scope: read.digest, as: 'values', target: target('f64', read.n).handoff })],
      ['leiden', (call, read) => call('fillObsValues', 'leiden', { scope: read.digest, as: 'codes', target: target('i32', read.n).handoff })],
      ['X_zpca', (call, read) => call('fillObsmRows', 'X_zpca', { scope: read.digest, target: target('f32', read.n * 4, 4).handoff })],
      ['neighbors_graph', (call, read, cells) => filledGraph(call, cells)],
    ]) {
      const twins = describeTwins({ n: N, order: 'priority', scope });
      const call = worker(t);
      await call('open', { source: pickedFolder(twins.base, 'computed.zarr') });
      await call('mount', [await compute(call, twins, { method: key, keep: element => element.key === key })]);
      const mounted = placed();
      // On the result's own scope, and on a scope of some of its cells.
      for (const cells of [scope, (scope ?? Uint32Array.from({ length: N }, (_, i) => i)).filter(i => i % 5 !== 0)]) {
        await fill(call, await call('defineScope', cells), cells);
        assert.equal(placed(), mounted, `${key} on ${scope === null ? 'every cell' : 'some cells'}, read at ${cells?.length ?? N} of them: not placed on the file's rows`);
      }
      await call('mount', []);
    }
  }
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
  const record = (await elsewhere('computedClaim', request.id, request.code)).record;
  await elsewhere('close');
  assert.deepEqual(await removeComputedResults([`result:${record.path}`], disk.environment), { removed: 1, held: 0 });

  const standing = await mounted('mount', [request]);
  assert.deepEqual(standing.results.map(({ made, reason, bytes, path: at }) => ({ made, reason, bytes, path: at })), [{ made: false, reason: 'never', bytes: 0, path: null }]);
  assert.deepEqual(standing.added, twins.refs, 'it is part of the dataset all the same');
  // What needs no value answers as the stored twin: the keys, each field's kind and categories, the probes, the metadata.
  for (const [method, ...args] of [
    ['probeMapping', { counts: false }], ['getDatasetMetadata'], ['getObsFieldKind', 'leiden'], ['getObsFieldInfo', 'leiden'],
    ['getObsFieldKind', 'pseudotime'], ['getObsFieldKind', 'n_neighbors'], ['getObsFieldKind', 'is_root'], ['hasConnectivities', 'neighbors_graph'],
    // A column of a data frame or of an array, offered as a field: its kind is said by what is said of its element.
    ['getObsFieldKind', 'zfates[Beta cells]'], ['getObsFieldKind', 'X_zpca[1]'],
    // A cell is said whole by its record: placed on the file's rows while its result is not here.
    ['readUns', 'zroot'],
    // A table says it is one, whatever of it is here.
    ['readUns', 'zz_pairs'],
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
    ['var', 'z_variable', 'readVarColumn', 'X', 'z_variable'], ['uns', 'zwaypoints', 'readUns', 'zwaypoints'],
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
  await sameAnswers(t, { stored, mounted }, contextOf(twins, {}, cells));

  // Written by other code since: it stands in again once it left the mount and is mounted anew.
  await mounted('mount', []);
  await keptCatalog(disk.environment).update(made.results[0].path, kept => ({ ...kept, format: 'other-layout' }));
  assert.deepEqual((await mounted('mount', [request])).results.map(result => [result.made, result.reason]), [[false, 'other-code']]);
  // Made again, and a page of it damaged: the read that meets it refuses, and it stands in from then on.
  const again = await compute(mounted, twins);
  await mounted('mount', []);
  const file = path.join(disk.root, (await mounted('computedClaim', again.id, again.code)).record.path);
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

test('a cell and cells are kept as original positions and read as the rows and names of the object they are on; one it has no row for is refused by its position', async t => {
  storage(t);
  // A priority-ordered file and a scope: a cell's file row is not its original position, nor its scope row.
  const twins = describeTwins({ n: N, order: 'priority', scope: twoThirds(N) });
  const { stored, mounted } = await openTwins(t, twins, { cellSubset: OPENINGS['a subsample'] });
  const root = twins.elements.find(element => element.key === 'zroot').cell;
  const waypoints = Array.from(twins.elements.find(element => element.key === 'zwaypoints').cells);
  const row = Number(await mounted('readUns', 'zroot'));
  assert.notEqual(row, root, 'the fixture places the root on a row that is not its position');
  assert.equal(twins.originals[row], root, 'the root\'s row on the file, however the open cells are ordered');
  assert.deepEqual(await mounted('readUns', 'zwaypoints'), waypoints.map(position => `cell-${position}`), 'the names of the cells, in their kept order');
  assert.deepEqual(await mounted('readUns', 'zwaypoints'), await stored('readUns', 'zwaypoints'));

  // A modality's own cell is its row among the modality's rows; one the modality did not measure has none.
  const mudata = describeTwins({ n: N, modalities: true });
  const opened = worker(t);
  await opened('open', { source: pickedFolder(mudata.base, 'computed.zarr') });
  const recipe = { method: 'cells', params: {}, inputs: [], scope: { cells: null, n: N }, seed: 0, keys: {} };
  const claim = await opened('computedClaim', await idOf(recipe), resultCode('cells'));
  const elements = [];
  for (const element of [
    { slot: 'uns', key: 'measured_root', modality: 'prot', role: 'final', cell: 6 },
    { slot: 'uns', key: 'unmeasured_root', modality: 'prot', role: 'final', cell: 7 },
    { slot: 'uns', key: 'some_unmeasured', modality: 'prot', role: 'final', cells: Uint32Array.of(4, 7, 9, 2) },
    { slot: 'uns', key: 'past_the_cells', role: 'final', cell: N },
  ]) elements.push(await opened('computedPut', claim.write, element));
  await opened('computedFinish', claim.write, { recipe, method: 'cells' });
  await opened('mount', [{ id: await idOf(recipe), code: resultCode(recipe.method), scope: { digest: null }, elements: elements.map(({ slot, key, modality, form, about }) => ({ slot, key, modality, form, about })) }]);
  // The proteins are measured on every other cell: the cell at position 6 is their row 3.
  assert.equal(Number(await opened('readUns', 'measured_root', { modality: 'prot' })), 3);
  const refused = (...args) => opened('readUns', ...args).then(() => assert.fail('answered'), error => error.message);
  assert.match(await refused('unmeasured_root', { modality: 'prot' }), /uns\['unmeasured_root'\] names a cell modality 'prot' has no row for \(original position 7\)/);
  assert.match(await refused('some_unmeasured', { modality: 'prot' }), /names 2 cells modality 'prot' has no row for \(the first at original position 7\)/);
  assert.match(await refused('past_the_cells'), new RegExp(`names a cell the dataset has no row for \\(original position ${N}\\)`));

  // A request that says another form than the result kept is refused before anything changes.
  const misnamed = elements.map(({ slot, key, modality, form, about }) => ({ slot, key, modality, form: key === 'measured_root' ? 'value' : form, about }));
  await assert.rejects(opened('mount', [{ id: await idOf(recipe), code: resultCode(recipe.method), scope: { digest: null }, elements: misnamed }]), { code: 'mount-form-differs' });
  assert.equal(Number(await opened('readUns', 'measured_root', { modality: 'prot' })), 3, 'the mount before it stands');
});

/** Where a data frame's index keeps its names: an array, or the values and mask of pandas' own strings. */
const indexPaths = frame => (isGroup(frame.get('_index')) ? ['_index/values', '_index/mask'] : ['_index']);

/** Twins whose text is pandas' own strings, of every frame a data frame of a result is indexed by. */
const NULLABLE_TEXT = [
  { n: N, order: 'priority', scope: twoThirds(N), nullableText: true },
  { n: N, modalities: true, own: 'prot', scope: twoThirds(N), nullableText: true },
  { n: N, raw: true, nullableText: true },
];

/** A twin's tree open in a reader of this thread: a MuData store through the MuData view, as the worker opens one. */
async function openTwin(tree, name, mudata) {
  if (!mudata) return openReader(tree, { name });
  const { root: store } = await openStore(tree, { name });
  const root = await muDataView(store, { name });
  const reader = new AnnDataReader();
  await reader.open(root, { format: MUDATA_ZARR_FORMAT, name });
  return { reader, root };
}

test('a data frame is presented on the open cells as its stored twin is: its rows placed, its index the open cells\' names, a modality\'s on the cells too', async t => {
  const disk = storage(t);
  for (const described of [
    { n: N, order: 'priority', scope: twoThirds(N) },
    { n: N, modalities: true, own: 'prot', scope: twoThirds(N) },
    { n: N, raw: true },
    ...NULLABLE_TEXT,
  ]) {
    for (const [opening, cellSubset] of Object.entries(OPENINGS)) {
      const twins = describeTwins(described);
      const open = async (tree, name) => {
        const { root: store } = await openStore(tree, { name });
        const root = described.modalities === true ? await muDataView(store, { name }) : store;
        const reader = new AnnDataReader();
        await reader.open(root, { format: described.modalities === true ? MUDATA_ZARR_FORMAT : ZARR_FORMAT, name, cellSubset });
        t.after(() => reader.close());
        return reader;
      };
      const stored = await open(twins.stored, 'stored.zarr');
      const base = await open(twins.base, 'computed.zarr');
      const store = createComputedStore({ identity: { kind: 'file', name: `frames-${JSON.stringify(described)}.zarr`, size: 1, lastModified: 1 }, opening, environment: disk.environment, betweenPieces: async () => {} });
      t.after(() => store.close());
      base.computed = store;
      await base.mount([await compute(Object.assign((method, ...args) => store[{ computedClaim: 'claim', computedPut: 'put', computedFinish: 'finish' }[method]](...args), {}), twins)]);
      // Of the cells (a modality's own on its rows, and on the cells), and of the genes (a modality's own in its group).
      const frames = twins.own === null
        ? [`obsm/${twins.at('zfates')}`, `${twins.raw ? 'raw/' : ''}varm/zTrends`]
        : [`obsm/${twins.at('zfates')}`, `mod/${twins.own}/obsm/zfates`, `mod/${twins.own}/varm/zTrends`];
      for (const at of frames) {
        for (const root of ['_root', '_fullRoot']) {
          await stored[root].load([{ path: at, depth: 2 }]);
          await base[root].load([{ path: at, depth: 2 }]);
          const [expected, actual] = [stored[root].get(at), base[root].get(at)];
          assert.ok(isGroup(expected) && isGroup(actual) && actual.attrs['encoding-type'] === 'dataframe', `${opening}, ${root}: ${at} is a data frame`);
          assert.deepEqual(actual.attrs['column-order'], expected.attrs['column-order'], `${opening}, ${root}: ${at}`);
          for (const name of [...indexPaths(expected), ...expected.attrs['column-order']]) {
            assert.deepEqual(Array.from(await actual.get(name).read()), Array.from(await expected.get(name).read()), `${opening}, ${root}: ${at}/${name}`);
          }
        }
      }
      // Its result not here: the frame stands in from its record, its columns listed and its index the cells', its
      // values refused until it is made.
      const request = await compute(Object.assign((method, ...args) => store[{ computedClaim: 'claim', computedPut: 'put', computedFinish: 'finish' }[method]](...args), {}), twins);
      const elsewhere = await open(twins.base, 'computed.zarr');
      elsewhere.computed = createComputedStore({ identity: null, opening: `${opening}-elsewhere`, environment: disk.environment });
      t.after(() => elsewhere.computed.close());
      const standing = await elsewhere.mount([request]);
      assert.deepEqual(standing.results.map(result => [result.made, result.reason]), [[false, 'never']]);
      for (const at of frames) {
        await stored._root.load([{ path: at, depth: 2 }]);
        await elsewhere._root.load([{ path: at, depth: 2 }]);
        const [expected, standIn] = [stored._root.get(at), elsewhere._root.get(at)];
        assert.deepEqual(standIn.attrs['column-order'], expected.attrs['column-order'], `${opening}: ${at} lists its columns while it is not here`);
        for (const name of indexPaths(expected)) assert.deepEqual(Array.from(await standIn.get(name).read()), Array.from(await expected.get(name).read()));
        const refused = await standIn.get(expected.attrs['column-order'][0]).read().then(() => null, error => error);
        assert.equal(refused?.code, COMPUTED_NOT_MADE, `${opening}: ${at}: ${refused?.message}`);
      }
    }
  }
});

test('a mount says how long each result takes to make again once the opening ends, and nothing of one that is kept', async t => {
  const disk = storage(t);
  const twins = describeTwins({ n: N });
  for (const [identity, again] of [
    [{ kind: 'file', name: 'kept.zarr', size: 1, lastModified: 1 }, 0],
    [{ kind: 'url', url: 'https://host.example/cells.zarr/', version: null }, 7],
    [null, 7],
  ]) {
    const { reader } = await openTwin(twins.base, 'computed.zarr', false);
    t.after(() => reader.close());
    const store = createComputedStore({ identity, opening: 'again', environment: disk.environment });
    t.after(() => store.close());
    reader.computed = store;
    const own = {
      computedClaim: (...args) => store.claim(...args),
      computedPut: (...args) => store.put(...args),
      computedFinish: (write, said) => store.finish(write, { ...said, made: { ms: 7 } }),
    };
    const { results } = await reader.mount([await compute((method, ...args) => own[method](...args), twins)]);
    assert.deepEqual(results.map(({ made, againMs }) => [made, againMs]), [[true, again]], JSON.stringify(identity));
  }
});

test('the copy of a dataset with mounted elements is the copy of its stored twin', async t => {
  const disk = storage(t);
  for (const described of [
    { n: N, order: 'priority' },
    { n: N, scope: twoThirds(N) },
    { n: N, raw: true },
    { n: N, modalities: true, own: 'rna', scope: twoThirds(N) },
    { n: N, modalities: true, own: 'prot' },
    ...NULLABLE_TEXT,
  ]) {
    const twins = describeTwins(described);
    const stored = await openTwin(twins.stored, 'stored.zarr', described.modalities === true);
    const base = await openTwin(twins.base, 'computed.zarr', described.modalities === true);
    t.after(() => stored.reader.close());
    t.after(() => base.reader.close());
    const store = createComputedStore({ identity: { kind: 'file', name: `twin-${JSON.stringify(described)}.zarr`, size: 1, lastModified: 1 }, opening: 'copy', environment: disk.environment, betweenPieces: async () => {} });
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
    // An element the plan does not write is left out, with nothing else moved: where it is, and where the cells are shown it.
    const own = twins.own;
    const without = base.reader.storedRoot({ without: [{ slot: 'obsm', key: 'X_umap', modality: own }, { slot: 'obs', key: 'leiden', modality: own }] });
    assert.deepEqual(without.get('obsm').keys().filter(key => !key.endsWith(':measured')), ['X_draw', twins.at('X_zpca'), twins.at('zfates')]);
    assert.ok(!without.get('obs').has(twins.at('leiden')) && without.get('obs').has(twins.at('pseudotime')));
    if (own !== null) {
      assert.deepEqual(without.get(`mod/${own}/obsm`).keys(), ['X_zpca', 'zfates']);
      assert.ok(!without.get(`mod/${own}/obs`).has('leiden') && without.get(`mod/${own}/obs`).has('pseudotime'));
    }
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
  const claim = await client.computedClaim(id, resultCode(method));
  let stored = claim.record?.elements;
  if (stored === undefined) {
    stored = [];
    for (const element of elements) stored.push(await client.computedPut(claim.write, element));
    await client.computedFinish(claim.write, { recipe, method });
  }
  return { id, code: resultCode(method), scope: { digest: null }, elements: stored.map(({ slot, key, modality, form, about }) => ({ slot, key, modality, form, about })) };
}

const clustering = n => ({ slot: 'obs', key: 'leiden', role: 'final', column: { kind: 'categorical', codes: Int32Array.from({ length: n }, (_, i) => i % 4), categories: ['a', 'b', 'c', 'd'], ordered: false } });
const embedding = (n, key, scale = 1) => ({ slot: 'obsm', key, role: 'final', array: { values: Float32Array.from({ length: n * 2 }, (_, i) => Math.sin(i) * scale), shape: [n, 2] } });

test('an array a run hands over is stored while the run\'s workers hold it: ended, its write fails at once and says so, and the reader goes on', async t => {
  storage(t);
  const client = await openClient(t);
  const n = client.nObs;
  const claim = await client.computedClaim(await idOf({ method: 'ended', params: {}, inputs: [], scope: { cells: null, n }, seed: 0, keys: {} }), resultCode('ended'));
  // A sender whose worker is gone: its end of the port says nothing.
  const { port1, port2 } = new MessageChannel();
  const life = new AbortController();
  holdSender(port1, life.signal);
  t.after(() => port2.close());
  const write = client.computedPut(claim.write, { slot: 'obsm', key: 'X_gone', role: 'final', array: { values: { type: 'f32', length: 2 * n, row: 2, port: port1 }, shape: [n, 2] } });
  const failed = assert.rejects(write, /the workers were ended/);
  life.abort(new Error('the workers were ended'));
  await failed;
  await client.computedAbort(claim.write);
  // Another result is stored as before.
  assert.equal((await computeWith(client, 'after', [embedding(n, 'X_after')])).elements.length, 1);
});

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
  assert.deepEqual(listed(stored), { key: 'leiden', kind: 'category', categories: null, categoryCount: CLUSTERS.length, codesDtype: null, codesMissingValue: null, palette: null, discovered: false, obsm: null });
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
  const placesOf = () => Object.fromEntries(adapter.getObsFields().fields.map(field => [field.key, field.fieldIndex]));
  const places = placesOf();
  const first = await computeWith(client, 'umap', [embedding(n, 'X_new'), clustering(n)]);
  const second = await computeWith(client, 'tsne', [embedding(n, 'X_other', 2)]);

  const { snapshot, changed } = await adapter.mount([second, first]);
  assert.equal(snapshot.results.length, 2);
  // The columns of the embeddings that joined are fields that joined, as the reader lists them.
  assert.deepEqual(changed, {
    fields: { added: ['leiden', 'X_other[0]', 'X_other[1]', 'X_new[0]', 'X_new[1]'], removed: [], replaced: [] },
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
  // Listed, a column of obs stands before every column of obsm; its position follows those there were, in mount order.
  const listed = adapter.getObsFields().fields;
  assert.deepEqual(listed.filter(field => field.obsm === null).at(-1).key, 'leiden');
  assert.deepEqual(listed.slice(-4).map(field => field.key), ['X_other[0]', 'X_other[1]', 'X_new[0]', 'X_new[1]']);
  assert.deepEqual(placesOf(), {
    ...places, ...Object.fromEntries(['X_other[0]', 'X_other[1]', 'X_new[0]', 'X_new[1]', 'leiden'].map((key, at) => [key, Object.keys(places).length + at])),
  }, 'no field there was moves');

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
  assert.deepEqual(afterDrop.changed.fields, { added: [], removed: ['X_other[0]', 'X_other[1]'], replaced: [] }, 'its columns leave with it');
  const dropped = { provider: createMappingLayoutProvider(adapter.getMappingCandidates()), pathOf: pathOf(adapter.getMappingCandidates()), dropped: afterDrop.changed.obsm.removed, replaced: afterDrop.changed.obsm.replaced };
  assert.throws(() => manager.rebind(dropped), { code: 'layout-source-removed' });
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
  assert.deepEqual(afterReplace.changed.fields, { added: [], removed: [], replaced: ['X_new[0]', 'X_new[1]'] }, 'its columns are another one\'s');
  const rebound = manager.rebind({ provider: createMappingLayoutProvider(adapter.getMappingCandidates()), pathOf: pathOf(adapter.getMappingCandidates()), dropped: [], replaced: ['X_new'] });
  assert.deepEqual(rebound, { moved: [], reread: [layoutNew], unregistered: [] });

  // Nothing mounted: the catalog and the fields as the file gives them.
  const none = await adapter.mount([]);
  assert.deepEqual(none.changed.fields, { added: [], removed: ['leiden', 'X_new[0]', 'X_new[1]'], replaced: [] });
  assert.deepEqual(adapter.getMappingCandidates().obsm, before.obsm);
  assert.deepEqual(adapter.getMetadata().obs_fields, fieldsBefore);
  assert.equal(adapter._obsFieldsMetadata[0], stored);
});

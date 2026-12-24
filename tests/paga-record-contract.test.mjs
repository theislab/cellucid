/**
 * What a file stores of a trajectory, as the reader reads it
 * (`data/anndata/paga-record.js`, `data/anndata/reader/compute-reads.js`
 * `listAbstractions`, `readPaga`, `storedRoot`, `storedElementFits`):
 *
 * - a stored PAGA is what scipy reads of what scanpy wrote
 *   (`tests/fixtures/paga-records/`, `scripts/generate-paga-records.py`):
 *   the connectivities' upper triangle, the tree's edges once a pair, the
 *   transitions from the column's group to the row's (the arrow
 *   `sc.pl.paga` draws), `pos` where `sc.pl.paga` wrote it, the groups'
 *   sizes and the column's categories, in an `.h5ad` and an AnnData Zarr;
 * - a record whose column's categories changed since, or whose
 *   connectivities are not symmetric, is read with why it is not drawn;
 *   one that is no graph of groups is none;
 * - the decoder takes CSR and CSC alike and refuses, in words, what no
 *   drawing can trust;
 * - the graphs of groups are listed from metadata and the one text naming
 *   their groups, never their matrices, once for the dataset as presented,
 *   a modality's own too; a computed one is listed and read as its stored
 *   twin is, and one whose values are not here is listed from its record,
 *   not made;
 * - a stored root is the cell of its row, on a file in priority order and
 *   on a modality's rows too, and is no root when it is no row;
 * - a stored element fits a structure by what it is, the store as stored.
 *
 * Without it a PAGA overlay, the UMAP start from PAGA and a pseudotime from
 * a stored root would read a stored record otherwise than scanpy wrote it,
 * or draw one whose groups are no longer its column's.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { STRUCTURES } from '../assets/js/app/compute/structures.js';
import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { ABSTRACTION_PARTS, abstractionProblem, isAbstraction, pagaAligned, pagaRecord } from '../assets/js/data/anndata/paga-record.js';
import { listAbstractions } from '../assets/js/data/anndata/reader/compute-reads.js';
import { canonicalJson } from '../assets/js/data/anndata/transcode/kept-format.js';
import { sha256Hex } from '../assets/js/utils/sha256.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import {
  array, categorical, dataFrame, dense, mapping, minimalAnnData, openReader, sparse, strings,
} from './helpers/anndata-store.mjs';
import { describeTwins, pickedFolder } from './helpers/mounted-twins.mjs';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import './helpers/anndata-reader-in-process.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'paga-records');
/** What scipy read of each fixture (`scripts/generate-paga-records.py`). */
const EXPECTED = JSON.parse(readFileSync(path.join(FIXTURES, 'expected.json'), 'utf8'));

/** A tab's reader worker: its requests by name, answered as the page's client is. */
function worker(t) {
  const handle = createAnnDataReaderHandler({ post: () => {} });
  let next = 1;
  const call = async (method, ...args) => {
    const { reply } = await handle({ id: next++, method, args });
    if (reply.error) throw Object.assign(new Error(reply.error.message), { code: reply.error.code ?? null });
    return reply.result;
  };
  t.after(() => call('close'));
  return call;
}

/** A fixture file open in a worker, as a person picks it. */
async function openFixture(t, name) {
  const call = worker(t);
  await call('open', { source: { file: new File([readFileSync(path.join(FIXTURES, name))], name) } });
  return call;
}

/** A described tree open in a worker, as a folder a person picks. */
async function openTree(t, tree, name = 'planted.zarr') {
  const call = worker(t);
  await call('open', { source: pickedFolder(tree, name) });
  return call;
}

/** Edges as plain lists, to compare with what scipy read. */
const listed = edges => (edges === null ? null : Object.fromEntries(Object.entries(edges).map(([name, values]) => [name, Array.from(values)])));

/** A read graph of groups in the words `expected.json` says it in. */
function asExpected(read) {
  return {
    key: read.key,
    groups: read.groups,
    n: read.n,
    categories: read.categories,
    tree: listed(read.tree),
    transitions: listed(read.transitions),
    pos: read.pos === null ? null : { dimensions: read.pos.dimensions, values: Array.from(read.pos.values) },
    sizes: read.sizes === null ? null : Array.from(read.sizes),
    ...(read.connectivities === null ? {} : { connectivities: listed(read.connectivities) }),
  };
}

test('a stored PAGA is what scipy reads of what scanpy wrote: the upper triangle, the tree, the transitions, pos, the sizes, the categories, in an .h5ad and an AnnData Zarr', async t => {
  for (const name of ['scanpy.h5ad', 'scanpy-pos.zarr.zip', 'velocity.h5ad']) {
    const call = await openFixture(t, name);
    const read = await call('readPaga', 'paga');
    const { problem: _problem, ...expected } = EXPECTED.files[name].paga;
    assert.deepEqual(asExpected(read), expected, name);
    assert.equal(read.problem, null, `${name}: drawn`);
    assert.equal(read.cells, 'all', `${name}: a stored one is of every cell`);
    assert.equal(read.modality, null);
    assert.ok(read.connectivities.w instanceof Float32Array && read.connectivities.a instanceof Uint32Array, `${name}: lists as drawn`);
    // Each edge once, smaller group first, in row order.
    for (let e = 0; e < read.connectivities.a.length; e++) assert.ok(read.connectivities.a[e] < read.connectivities.b[e]);
    assert.equal(await call('readPaga', 'absent'), null, `${name}: no record, none`);
    // A record of uns that is no graph of groups (scanpy's neighbors record) is read as none drawn, with why.
    assert.match((await call('readPaga', 'neighbors')).problem, /no graph of groups/);
  }
  // The sizes a computed result names under its own key, else scanpy's; one that is not one count a group is none.
  const call = await openFixture(t, 'scanpy.h5ad');
  assert.equal((await call('readPaga', 'paga', { sizes: 'absent_sizes' })).sizes, null);
  await assert.rejects(call('readPaga', 'paga/connectivities'), { code: 'uns-element-name' });
});

test('a record whose column changed since, or whose connectivities are not symmetric, is read with why it is not drawn', async t => {
  const misaligned = await (await openFixture(t, 'misaligned.h5ad'))('readPaga', 'paga');
  const { problem: _problem, ...expected } = EXPECTED.files['misaligned.h5ad'].paga;
  assert.deepEqual(asExpected(misaligned), expected, 'read whole all the same');
  assert.match(misaligned.problem, /5 groups.*4 categories/);
  const asymmetric = await (await openFixture(t, 'asymmetric.h5ad'))('readPaga', 'paga');
  assert.equal(asymmetric.connectivities, null);
  assert.equal(asymmetric.tree, null);
  assert.equal(asymmetric.groups, 'clusters');
  assert.match(asymmetric.problem, /connectivities.*symmetric/);
});

test('the graphs of groups are listed by their shape, from metadata: scanpy\'s, scVelo\'s, none from another record', async t => {
  const of = (overrides = {}) => [{
    key: 'paga', modality: null, groups: 'clusters', n: 5, tree: true, pos: false, transitions: false, computed: false, made: true, problem: null, ...overrides,
  }];
  const cases = {
    'scanpy.h5ad': of(),
    'scanpy-pos.zarr.zip': of({ pos: true }),
    'velocity.h5ad': of({ transitions: true }),
    // Asymmetry is in the values: the listing offers it, the read says why it is not drawn.
    'asymmetric.h5ad': of(),
  };
  for (const [name, expected] of Object.entries(cases)) assert.deepEqual(await (await openFixture(t, name))('listAbstractions'), expected, name);
  const [misaligned] = await (await openFixture(t, 'misaligned.h5ad'))('listAbstractions');
  assert.match(misaligned.problem, /5 groups.*4 categories/);
});

// ---------------------------------------------------------------------------
// A planted graph of four groups.

/** A text scalar as anndata writes one. */
const text = value => array([value], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } });

/** Connectivities of four groups in a path 0–1–2–3 with a weak 0–2, symmetric, as CSR. */
const CONNECTIVITIES = {
  indptr: Int32Array.of(0, 2, 4, 7, 8), indices: Int32Array.of(1, 2, 0, 2, 0, 1, 3, 2), data: Float64Array.of(0.8, 0.05, 0.8, 0.6, 0.05, 0.6, 0.4, 0.4),
};
/** The tree, each edge stored once in one of its two rows. */
const TREE = { indptr: Int32Array.of(0, 1, 1, 2, 3), indices: Int32Array.of(1, 1, 2), data: Float64Array.of(0.8, 0.6, 0.4) };
const CELLS = 8;
const CODES = Int8Array.of(0, 0, 1, 1, 2, 2, 3, 3);

/** A graph of four groups as anndata writes it, with `pos` and the groups' sizes. */
function plantedPaga({ groups = 'clusters', pos = true } = {}) {
  return mapping({
    connectivities: sparse({ ...CONNECTIVITIES, shape: [4, 4], dataDtype: '<f8' }),
    connectivities_tree: sparse({ ...TREE, shape: [4, 4], dataDtype: '<f8' }),
    groups: text(groups),
    ...(pos ? { pos: dense(Float64Array.of(0, 0, 1, 0, 2, 1, 3, 1), [4, 2], { dtype: '<f8' }) } : {}),
  });
}

/** A dataset of eight cells in four groups holding `uns`. */
const plantedDataset = (uns, obs = {}) => minimalAnnData({
  nObs: CELLS,
  obs: { clusters: categorical(CODES, ['a', 'b', 'c', 'd']), ...obs },
  extra: { uns: mapping(uns) },
});

/** The value `readUns` reads of `plantedPaga()`, CSR or CSC (a symmetric matrix is its own transpose). */
const pagaValue = ({ format = 'csr', tree = TREE, transitions = null, pos = true } = {}) => ({
  connectivities: { $sparse: { format, shape: [4, 4], ...CONNECTIVITIES } },
  connectivities_tree: { $sparse: { format: 'csr', shape: [4, 4], ...tree } },
  ...(transitions === null ? {} : { transitions_confidence: { $sparse: { format: 'csr', shape: [4, 4], ...transitions } } }),
  groups: 'clusters',
  ...(pos ? { pos: { $array: Float64Array.of(0, 0, 1, 0, 2, 1, 3, 1), shape: [4, 2] } } : {}),
});

test('the decoder takes CSR and CSC alike, a tree stored either way, and transitions from the column\'s group to the row\'s', async () => {
  const fromCsr = await pagaRecord(pagaValue(), { key: 'paga' });
  const fromCsc = await pagaRecord(pagaValue({ format: 'csc' }), { key: 'paga' });
  assert.deepEqual(fromCsc, fromCsr);
  assert.deepEqual(listed(fromCsr.connectivities), { a: [0, 0, 1, 2], b: [1, 2, 2, 3], w: [0.8, 0.05, 0.6, 0.4].map(Math.fround) });
  assert.deepEqual(listed(fromCsr.tree), { a: [0, 1, 2], b: [1, 2, 3], w: [0.8, 0.6, 0.4].map(Math.fround) });
  assert.deepEqual({ ...fromCsr.pos, values: Array.from(fromCsr.pos.values) }, { values: [0, 0, 1, 0, 2, 1, 3, 1], dimensions: 2 });
  assert.equal(fromCsr.transitions, null);
  // A tree stored in both rows of an edge, with one weight, is the same tree.
  const both = { indptr: Int32Array.of(0, 1, 3, 5, 6), indices: Int32Array.of(1, 0, 2, 1, 3, 2), data: Float64Array.of(0.8, 0.8, 0.6, 0.6, 0.4, 0.4) };
  assert.deepEqual((await pagaRecord(pagaValue({ tree: both }), { key: 'paga' })).tree, fromCsr.tree);
  // Entry [i, j] is a transition from j to i; a stored zero and a group's transition to itself are none.
  const transitions = { indptr: Int32Array.of(0, 1, 3, 4, 4), indices: Int32Array.of(0, 0, 3, 1), data: Float64Array.of(0.5, 0.3, 0, 0.2) };
  assert.deepEqual(listed((await pagaRecord(pagaValue({ transitions }), { key: 'paga' })).transitions), { from: [0, 1], to: [1, 2], w: [0.3, 0.2].map(Math.fround) });
  assert.equal((await pagaRecord(pagaValue({ pos: false }), { key: 'paga' })).pos, null, 'tl.paga writes no pos');
});

test('a step reads a graph of groups as the parts its record\'s reader answers, sized from the record or bounded by what its maker declares', async () => {
  const record = await pagaRecord(pagaValue(), { key: 'paga' });
  const { parts, partOf, sizeOf, sizeMost, groupsOf, decode } = ABSTRACTION_PARTS;
  assert.deepEqual(await decode(pagaValue(), { key: 'paga' }), record);
  assert.equal(groupsOf(record), 'clusters');
  assert.deepEqual(Object.fromEntries(parts.map(part => [part, Array.from(partOf(record, part))])), {
    edgeA: [0, 0, 1, 2], edgeB: [1, 2, 2, 3], edgeW: [0.8, 0.05, 0.6, 0.4].map(Math.fround), pos: [0, 0, 1, 0, 2, 1, 3, 1],
  });
  assert.deepEqual(sizeOf(record), { groups: 4, edges: 4, dimensions: 2 });
  const placeless = await pagaRecord(pagaValue({ pos: false }), { key: 'paga' });
  assert.equal(partOf(placeless, 'pos'), null);
  assert.deepEqual(sizeOf(placeless), { groups: 4, edges: 4, dimensions: null });
  assert.throws(() => partOf(record, 'codes'), error => error.code === 'unknown-part');
  // Before it is made: its rows' entries hold each edge both ways, and no more edges than its pairs of groups.
  const lengths = { indptr: CONNECTIVITIES.indptr.length, indices: CONNECTIVITIES.indices.length, pos: 8 };
  assert.deepEqual(sizeMost(lengths), { groups: 4, edges: 4, dimensions: 2 });
  assert.deepEqual(sizeMost({ indptr: 4, indices: 40, pos: 9 }), { groups: 3, edges: 3, dimensions: 3 });
});

test('the decoder says, in words, why a record cannot be drawn', async () => {
  const problem = async (value, pattern) => {
    const read = await pagaRecord(value, { key: 'paga' });
    assert.ok('problem' in read, JSON.stringify(value).slice(0, 80));
    assert.match(read.problem, pattern);
  };
  await problem(null, /no record/);
  await problem([1, 2], /no record/);
  await problem({ $sparse: pagaValue().connectivities.$sparse }, /no record/);
  await problem({ groups: 'clusters' }, /no graph of groups/);
  await problem({ ...pagaValue(), groups: 3 }, /no graph of groups/);
  await problem({ ...pagaValue(), groups: '' }, /names no obs column/);
  await problem({ ...pagaValue(), connectivities: { $sparse: { format: 'csr', shape: [4, 3], indptr: Int32Array.of(0, 0, 0, 0, 0), indices: new Int32Array(0), data: new Float64Array(0) } } }, /4 × 3/);
  await problem({ ...pagaValue(), connectivities_tree: { $array: new Float64Array(16), shape: [4, 4] } }, /connectivities_tree'\] is no sparse matrix/);
  await problem({ ...pagaValue(), connectivities_tree: { $sparse: { format: 'csr', shape: [3, 3], indptr: new Int32Array(4), indices: new Int32Array(0), data: new Float64Array(0) } } }, /3 × 3; the connectivities are 4 × 4/);
  await problem({ ...pagaValue(), pos: { $array: new Float64Array(16), shape: [4, 4] } }, /pos'\] is 4 × 4/);
  await problem({ ...pagaValue(), pos: { $array: Float64Array.of(0, 0, 1, 0, 2, NaN, 3, 1), shape: [4, 2] } }, /not a finite number/);
  const asymmetric = { ...CONNECTIVITIES, data: Float64Array.of(0.8, 0.05, 0.8, 0.6, 0.05, 0.6, 0.4, 0.3) };
  await problem({ ...pagaValue(), connectivities: { $sparse: { format: 'csr', shape: [4, 4], ...asymmetric } } }, /connectivities'\] cannot be drawn.*symmetric/);
  const negative = { ...CONNECTIVITIES, data: Float64Array.of(-0.8, 0.05, -0.8, 0.6, 0.05, 0.6, 0.4, 0.4) };
  await problem({ ...pagaValue(), connectivities: { $sparse: { format: 'csr', shape: [4, 4], ...negative } } }, /non-negative/);
  await problem(pagaValue({ tree: { indptr: Int32Array.of(0, 2, 2, 3, 4), indices: Int32Array.of(1, 1, 1, 2), data: Float64Array.of(0.8, 0.8, 0.6, 0.4) } }), /\[0, 1\] twice/);
  await problem(pagaValue({ tree: { indptr: Int32Array.of(0, 1, 2, 3, 3), indices: Int32Array.of(1, 0, 3), data: Float64Array.of(0.8, 0.7, 0.4) } }), /groups 0 and 1 twice, with two weights/);
  await problem(pagaValue({ tree: { indptr: Int32Array.of(0, 1, 1, 1, 1), indices: Int32Array.of(7), data: Float64Array.of(0.8) } }), /group 7 of 4/);
  await problem(pagaValue({ transitions: { indptr: Int32Array.of(0, 1, 1, 1, 1), indices: Int32Array.of(1), data: Float64Array.of(Infinity) } }), /transitions_confidence'\] holds the weight Infinity/);
  // The shape rule is one for a listing's metadata and a read's values.
  assert.equal(isAbstraction({ groups: 'g', connectivities: { format: null, shape: [2, 2] }, tree: null, transitions: null, pos: null }), false);
  assert.equal(abstractionProblem({ groups: 'g', connectivities: { format: 'csc', shape: [2, 2] }, tree: null, transitions: null, pos: { shape: [2, 3] } }, 'paga'), null);
});

test('a graph of groups is by its column\'s categories: one a category when stored, the very categories in order when computed', () => {
  const stored = { key: 'paga', groups: 'leiden', n: 3 };
  assert.equal(pagaAligned(stored, ['a', 'b', 'c']), null);
  assert.equal(pagaAligned(stored, 3), null, 'by their count where their names are not read');
  assert.match(pagaAligned(stored, ['a', 'b']), /uns\['paga'\] has 3 groups; obs\['leiden'\] has 2 categories/);
  assert.match(pagaAligned(stored, null), /obs\['leiden'\], which this dataset does not hold as categories/);
  const computed = { ...stored, recorded: ['a', 'b', 'c'] };
  assert.equal(pagaAligned(computed, ['a', 'b', 'c']), null);
  assert.match(pagaAligned(computed, ['a', 'c', 'b']), /categories changed since/);
  assert.equal(pagaAligned(computed, 3), null, 'a listing judges a computed one by its count');
  assert.match(pagaAligned(computed, ['a', 'b']), /Computed by the 3 groups obs\['leiden'\] had; it now has 2/);
});

test('the listing reads metadata and the one text naming the groups, never a matrix or a category, once for the dataset as presented', async t => {
  const tree = plantedDataset({
    paga: plantedPaga(),
    // scanpy's neighbors record and a record holding text named groups: no graph of groups, and its text is not read.
    neighbors: mapping({ connectivities_key: text('connectivities'), params: mapping({ n_neighbors: array([15n], { dtype: '<i8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } }) }) }),
    rank_genes_groups: mapping({ groups: text('all'), names: strings(['g']) }),
    clusters_sizes: array(BigInt64Array.of(2n, 2n, 2n, 2n), { dtype: '<i8' }),
  });
  const { reader, fetched } = await openReader(tree);
  t.after(() => reader.close());
  const before = fetched.length;
  const listing = await listAbstractions(reader);
  assert.deepEqual(listing, [{ key: 'paga', modality: null, groups: 'clusters', n: 4, tree: true, pos: true, transitions: false, computed: false, made: true, problem: null }]);
  assert.deepEqual(fetched.slice(before).map(key => key.slice(0, key.lastIndexOf('/'))), ['uns/paga/groups'], 'only the text naming its groups is read');
  const again = fetched.length;
  assert.deepEqual(await listAbstractions(reader), listing);
  assert.equal(fetched.length, again, 'asked again, it reads nothing');
  const signal = AbortSignal.abort();
  await assert.rejects(listAbstractions(reader, { signal }), error => error.name === 'AbortError');
});

test('a modality\'s graph of groups is listed and read under its modality, by its own column', async t => {
  const twins = describeTwins({ n: 16, modalities: true, own: 'prot' });
  // The proteins measure every other cell: a graph of the batch column's three groups among them.
  const prot = twins.stored.children.mod.children.prot;
  prot.children.obs.children.kind = categorical(Int8Array.from({ length: 8 }, (_, i) => i % 3), ['x', 'y', 'z']);
  prot.children.obs.attrs['column-order'] = [...prot.children.obs.attrs['column-order'], 'kind'];
  const symmetric3 = { indptr: Int32Array.of(0, 1, 3, 4), indices: Int32Array.of(1, 0, 2, 1), data: Float32Array.of(0.5, 0.5, 0.25, 0.25) };
  prot.children.uns = mapping({ ...prot.children.uns.children, paga: mapping({ connectivities: sparse({ ...symmetric3, shape: [3, 3] }), groups: text('kind') }) });
  const call = await openTree(t, twins.stored, 'stored.zarr');
  assert.deepEqual(await call('listAbstractions'), [{ key: 'paga', modality: 'prot', groups: 'kind', n: 3, tree: false, pos: false, transitions: false, computed: false, made: true, problem: null }]);
  const read = await call('readPaga', 'paga', { modality: 'prot' });
  assert.deepEqual(read.categories, ['x', 'y', 'z']);
  assert.deepEqual(listed(read.connectivities), { a: [0, 1], b: [1, 2], w: [0.5, 0.25] });
  assert.equal(read.problem, null);
  assert.equal(await call('readPaga', 'paga'), null, 'the dataset\'s own uns holds none');
  await assert.rejects(call('readPaga', 'paga', { modality: 'absent' }), { code: 'modality-unknown' });
});

// ---------------------------------------------------------------------------
// A computed graph of groups, mounted: read as its stored twin is.

const idOf = recipe => sha256Hex(new TextEncoder().encode(canonicalJson(recipe)));

/** Storage that is this test's own (the reader worker's computed store names no environment). */
function storage(t) {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
}

/** Store one result of `elements` through the worker `call`, and answer the request that mounts it. */
async function computeWith(call, elements, { scope = { digest: null }, n = CELLS } = {}) {
  const recipe = { method: 'paga', params: {}, inputs: [], scope: { cells: scope.digest, n }, seed: 0, keys: {} };
  const id = await idOf(recipe);
  const claim = await call('computedClaim', id, resultCode('paga'));
  const stored = [];
  for (const element of elements) stored.push(await call('computedPut', claim.write, structuredClone(element)));
  await call('computedFinish', claim.write, { recipe, method: 'paga' });
  return { id, code: resultCode('paga'), scope, elements: stored.map(({ slot, key, modality, about }) => ({ slot, key, modality, about })) };
}

test('a computed graph of groups is listed and read as its stored twin is, and one whose values are not here is listed from its record, not made', async t => {
  storage(t);
  const stored = await openTree(t, plantedDataset({ paga: plantedPaga(), clusters_sizes: array(BigInt64Array.of(2n, 2n, 2n, 2n), { dtype: '<i8' }) }), 'stored.zarr');
  const mounted = await openTree(t, plantedDataset({}), 'computed.zarr');
  assert.deepEqual(await mounted('listAbstractions'), [], 'listed before the mount: none');
  const request = await computeWith(mounted, [
    { slot: 'uns', key: 'paga', modality: null, role: 'final', value: pagaValue() },
    { slot: 'uns', key: 'clusters_sizes', modality: null, role: 'final', value: { $array: Int32Array.of(2, 2, 2, 2), shape: [4] } },
  ]);
  // What the result recorded of the groups it ran on travels with its element.
  const recorded = { groups: 'clusters', categories: ['a', 'b', 'c', 'd'] };
  request.elements = request.elements.map(element => (element.key === 'paga' ? { ...element, about: { ...element.about, ...recorded } } : element));
  await mounted('mount', [request]);
  assert.deepEqual(await mounted('readPaga', 'paga'), await stored('readPaga', 'paga'));
  // The mount presents the dataset anew: the listing is read again.
  const [storedListing, mountedListing] = [await stored('listAbstractions'), await mounted('listAbstractions')];
  assert.deepEqual(mountedListing, storedListing.map(entry => ({ ...entry, computed: true })));
  await mounted('mount', []);
  assert.deepEqual(await mounted('listAbstractions'), [], 'and again once it leaves');
  // The store as stored holds no computed element: it is no file's own.
  assert.deepEqual(await mounted('storedElementFits', { slot: 'uns', key: 'paga' }, STRUCTURES['uns.abstraction']), { fits: false, why: 'uns/paga is not stored.' });

  // A result not in this browser stands in: listed from what it recorded, nothing made.
  const standIn = await openTree(t, plantedDataset({}), 'stand-in.zarr');
  const absent = { id: 'e'.repeat(64), scope: { digest: null }, elements: [{ slot: 'uns', key: 'paga_2', modality: null, about: { encoding: 'dict', ...recorded } }] };
  await standIn('mount', [absent]);
  assert.deepEqual(await standIn('listAbstractions'), [{ key: 'paga_2', modality: null, groups: 'clusters', n: 4, tree: null, pos: null, transitions: null, computed: true, made: false, problem: null }]);
  // Read, it is made first: here nothing can make it, and the read says so.
  await assert.rejects(standIn('readPaga', 'paga_2'), error => error.code === 'COMPUTED_NOT_MADE');
});

// ---------------------------------------------------------------------------
// A stored root.

test('a stored root is the cell of its row: its original position and name, on a file in priority order and on a modality\'s rows', async t => {
  assert.deepEqual(await (await openFixture(t, 'scanpy.h5ad'))('storedRoot'), { key: 'iroot', ...EXPECTED.files['scanpy.h5ad'].root, position: EXPECTED.files['scanpy.h5ad'].root.row });
  const scalar = value => array([value], { dtype: typeof value === 'bigint' ? '<i8' : '<f8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } });
  // A file in priority order: row 5 is another cell's original position.
  const twins = describeTwins({ n: 24, order: 'priority' });
  twins.stored.children.uns.children.iroot = scalar(5n);
  twins.stored.children.uns.children.iroot_2 = scalar(2.5);
  twins.stored.children.uns.children.iroot_3 = scalar(24n);
  const call = await openTree(t, twins.stored, 'stored.zarr');
  const position = twins.originals[5];
  assert.notEqual(position, 5, 'the planted order moves the cell');
  assert.deepEqual(await call('storedRoot'), { key: 'iroot', row: 5, position, name: `cell-${position}` });
  assert.match((await call('storedRoot', { key: 'iroot_2' })).problem, /no row of the 24 cells/);
  assert.match((await call('storedRoot', { key: 'iroot_3' })).problem, /no row/);
  assert.equal(await call('storedRoot', { key: 'absent' }), null);
  // A modality's root is a row of the modality: the proteins measure every other cell.
  const mudata = describeTwins({ n: 16, modalities: true, own: 'prot' });
  const prot = mudata.stored.children.mod.children.prot;
  prot.children.uns = mapping({ ...prot.children.uns.children, iroot: scalar(3n) });
  const ofModality = await (await openTree(t, mudata.stored, 'stored.zarr'))('storedRoot', { modality: 'prot' });
  assert.deepEqual(ofModality, { key: 'iroot', row: 3, position: 6, name: 'cell-6' });
});

// ---------------------------------------------------------------------------
// Whether a stored element is a result's.

test('a stored element fits a structure by what it is: its form, its encoding, the columns its landing shows, a graph by its groups', async t => {
  const rows = (width, n = CELLS) => dense(Float32Array.from({ length: n * width }, (_, i) => i / 10), [n, width]);
  const tree = plantedDataset({
    paga: plantedPaga(),
    misaligned: mapping({ connectivities: sparse({ ...TREE, shape: [4, 4], dataDtype: '<f8' }), groups: text('kind') }),
    diffmap_evals: array(Float32Array.of(1, 0.9, 0.8), { dtype: '<f4' }),
    neighbors: mapping({ connectivities_key: text('connectivities') }),
    iroot: array([3n], { dtype: '<i8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } }),
    palantir_waypoints: strings(['cell-1', 'cell-4']),
    liana_res: dataFrame({ _index: strings(['0']), source: strings(['x']), magnitude_rank: array(Float64Array.of(0.1)) }),
  }, { score: array(Float32Array.from({ length: CELLS }, (_, i) => i), { dtype: '<f4' }), kind: categorical(Int8Array.from({ length: CELLS }, (_, i) => i % 3), ['x', 'y', 'z']) });
  tree.children.obsm = mapping({
    X_diffmap: rows(3),
    X_flat: rows(1),
    palantir_fate_probabilities: dataFrame({ _index: strings(Array.from({ length: CELLS }, (_, i) => `cell-${i}`)), Beta: array(new Float32Array(CELLS)) }),
  });
  tree.children.obsp = mapping({ connectivities: sparse({ shape: [CELLS, CELLS], indptr: new Int32Array(CELLS + 1), indices: new Int32Array(0), data: new Float32Array(0) }) });
  const call = await openTree(t, tree);
  const fits = (slot, key, structure) => call('storedElementFits', { slot, key, modality: null }, STRUCTURES[structure]);
  const yes = { fits: true, why: null };
  assert.deepEqual(await fits('obs', 'clusters', 'obs.labels'), yes);
  assert.deepEqual(await fits('obs', 'score', 'obs.numbers'), yes);
  assert.match((await fits('obs', 'score', 'obs.labels')).why, /holds no categories/);
  assert.match((await fits('obs', 'clusters', 'obs.numbers')).why, /no number a row/);
  assert.deepEqual(await fits('obsm', 'X_diffmap', 'obsm.components'), yes);
  assert.deepEqual(await fits('obsm', 'X_flat', 'obsm.latent'), yes);
  assert.match((await fits('obsm', 'X_flat', 'obsm.components')).why, /1 column; it needs 2/);
  assert.deepEqual(await fits('obsm', 'palantir_fate_probabilities', 'obsm.table'), yes);
  assert.match((await fits('obsm', 'palantir_fate_probabilities', 'obsm.space')).why, /no dense array/);
  assert.match((await fits('obsm', 'X_diffmap', 'obsm.table')).why, /no data frame/);
  assert.deepEqual(await fits('obsp', 'connectivities', 'obsp.connectivities'), yes);
  assert.deepEqual(await fits('uns', 'diffmap_evals', 'uns.eigenvalues'), yes);
  assert.match((await fits('uns', 'neighbors', 'uns.eigenvalues')).why, /no array of numbers/);
  assert.deepEqual(await fits('uns', 'neighbors', 'uns.record'), yes);
  assert.deepEqual(await fits('uns', 'paga', 'uns.abstraction'), yes);
  assert.match((await fits('uns', 'neighbors', 'uns.abstraction')).why, /no graph of groups/);
  assert.match((await fits('uns', 'misaligned', 'uns.abstraction')).why, /4 groups; obs\['kind'\] has 3 categories/);
  assert.deepEqual(await fits('uns', 'iroot', 'uns.cell'), yes);
  assert.match((await fits('uns', 'diffmap_evals', 'uns.cell')).why, /no row of a cell/);
  assert.deepEqual(await fits('uns', 'palantir_waypoints', 'uns.cells'), yes);
  assert.match((await fits('uns', 'diffmap_evals', 'uns.cells')).why, /names no cells/);
  assert.deepEqual(await fits('uns', 'liana_res', 'uns.table'), yes);
  assert.match((await fits('uns', 'neighbors', 'uns.table')).why, /no table/);
  assert.match((await fits('obsm', 'X_absent', 'obsm.components')).why, /obsm\/X_absent is not stored/);
});

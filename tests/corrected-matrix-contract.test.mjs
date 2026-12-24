/**
 * Counts without their ambient RNA (`data/anndata/reader/corrected.js`,
 * `numerics/corrected-counts.js`): a matrix a computation made that holds
 * no value of its own is read, through every read of a matrix, as the layer
 * a tool would have stored.
 *
 * The proof is by twins: the same dataset with the corrected counts stored
 * in the file, worked out here cell by cell from their definition, and
 * without them but with a result that says what they are made of. For every
 * read (genes whole, by their entries, and as they arrive; some genes in
 * some cells; whole cells; a run's pass), the two answer the same bits:
 *
 * - of a matrix stored by cells, by genes and dense, `X` or a layer, on a
 *   file in its own order and one in priority order, with every cell open
 *   and a subsample, and of a modality that measured some of the cells;
 * - with cells that have no estimate or no cluster, a cell that is all
 *   ambient, genes of no ratio, and cells outside the result's scope, whose
 *   counts stay as they are.
 *
 * Without it a computation, a plot and the file a person saves could each
 * correct a count otherwise, or one of them not at all.
 *
 * Surface proteins normalized by dsb (`data/anndata/reader/normalized.js`,
 * `numerics/dsb-values.js`) are read the same way and proved by the same
 * twins, the stored one a dense matrix whatever the counts' layout, since a
 * count of 0 has a value too: with cells of no protein count, which have
 * none, and a protein with no background.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { SUBSAMPLE_SPEC_VERSION } from '../assets/js/data/subsample.js';
import { priorityPositions } from '../assets/js/data/anndata/priority-layout.js';
import { canonicalJson } from '../assets/js/data/anndata/transcode/kept-format.js';
import { cellSetDigest } from '../assets/js/data/cell-identity.js';
import { COMPUTED_NOT_MADE } from '../assets/js/data/kept/not-made.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import { log } from '../assets/js/numerics/det-math.js';
import { BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { sha256Hex } from '../assets/js/utils/sha256.js';
import { columnWindowMatrix } from '../assets/js/data/anndata/views/view-nodes.js';
import { normalizedMatrix } from '../assets/js/data/anndata/views/normalized-matrix.js';
import { annData, array, dataFrame, dense, group, mapping, openReader, sparse, strings } from './helpers/anndata-store.mjs';
import './helpers/anndata-reader-in-process.mjs';
import { openFixture, target } from './helpers/compute-reads.mjs';
import { cutOf, passMatrixOf, streamReader, wireOf } from './helpers/matrix-pass.mjs';
import { pickedFolder } from './helpers/mounted-twins.mjs';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';

const N = 700;
const GENES = 11;
const CLUSTERS = 3;
const PRIORITY_SEED = 11;
const LAYER = 'decontXcounts';

/** What was counted of a gene in the cell at original position `p`, and what the result says of the cell and of the gene. */
const countOf = (p, gene) => ((p * 7 + gene * 5 + p * gene) % 9 < 4 ? 0 : 1 + ((p * gene + p) % 23));
const shareOf = p => (p % 17 === 3 ? NaN : p % 19 === 0 ? 1 : p % 13 === 0 ? 0 : Math.fround(((p * 37) % 97) / 100));
const clusterOf = p => (p % 11 === 4 ? -1 : p % CLUSTERS);
const ratioOf = (gene, cluster) => (gene % 5 === 2 && cluster === 1 ? NaN : gene === 4 ? 0 : Math.fround(((gene + 1) * (cluster + 2)) / 7));

/** The corrected count by its definition: the count, less the part of it the cell's cluster and share say is ambient. */
function correctedOf(p, gene, inScope) {
  const count = countOf(p, gene);
  const share = shareOf(p);
  const cluster = clusterOf(p);
  if (!inScope(p) || cluster < 0 || Number.isNaN(share) || Number.isNaN(ratioOf(gene, cluster))) return count;
  // A cell that is all ambient is read as the largest share below one, so no count of it is lost.
  const ambient = share === 1 ? 1 - 2 ** -24 : share;
  return Math.fround(count / (1 + ratioOf(gene, cluster) * (ambient / (1 - ambient))));
}

/** What the result says of proteins normalized by dsb: a background and a slope a protein, a noise a cell. */
/** Of gene 8, whose cells' noise is left in, a count of 0 is a value of 0: no entry. */
const meanOf = gene => (gene === 8 ? log(10) : 2.3 + gene / 7);
const spreadOf = gene => 0.06 + gene / 13;
const slopeOf = gene => (gene === 6 ? NaN : Math.fround(gene === 8 ? 0 : (gene - 4) / 9));
const noiseOf = p => (p % 17 === 3 ? NaN : Math.fround(((p * 37) % 97) / 25 - 2));

/** The normalized value by its definition: the logarithm's distance above the background, less the cell's noise along the protein's slope. */
const normalizedOf = (p, gene, inScope) => (inScope(p) ? Math.fround((log(countOf(p, gene) + 10) - meanOf(gene)) / spreadOf(gene) - slopeOf(gene) * noiseOf(p)) : NaN);

/** A matrix of `rows` cells by `GENES`, stored as `format`, its value at a row and a gene `valueOf(row, gene)`. */
function matrixOf(format, rows, valueOf) {
  if (format === 'dense') return dense(Float32Array.from({ length: rows * GENES }, (_, i) => valueOf(Math.floor(i / GENES), i % GENES)), [rows, GENES]);
  const [majors, minors] = format === 'csr' ? [rows, GENES] : [GENES, rows];
  const indptr = new Int32Array(majors + 1);
  const indices = [];
  const data = [];
  for (let major = 0; major < majors; major++) {
    for (let minor = 0; minor < minors; minor++) {
      const value = format === 'csr' ? valueOf(major, minor) : valueOf(minor, major);
      if (value === 0) continue;
      indices.push(minor);
      data.push(value);
    }
    indptr[major + 1] = data.length;
  }
  return sparse({ format, data: Float32Array.from(data), indices: Int32Array.from(indices), indptr, shape: [rows, GENES], chunks: 257 });
}

const scalar = value => array([BigInt(value)], { dtype: '<i8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } });

/** The elements of a result that makes the layer, by what it makes of the counts `of` on `cells`, with the layer's value. */
const MAKES = {
  corrected: {
    valueOf: correctedOf,
    storedAs: format => format,
    elements: ({ cells, of, own, categories }) => [
      { slot: 'obs', key: 'decontX_contamination', modality: own, role: 'final', column: { kind: 'numbers', values: Float32Array.from(cells, shareOf) } },
      { slot: 'obs', key: 'decontX_clusters', modality: own, role: 'final', column: { kind: 'categorical', codes: Int32Array.from(cells, clusterOf), categories, ordered: false } },
      { slot: 'varm', key: 'decontX_ratio', modality: own, role: 'final', array: { values: Float32Array.from({ length: GENES * CLUSTERS }, (_, i) => ratioOf(Math.floor(i / CLUSTERS), i % CLUSTERS)), shape: [GENES, CLUSTERS] } },
      { slot: 'layers', key: LAYER, modality: own, role: 'final', matrix: { of, share: 'decontX_contamination', groups: 'decontX_clusters', ratio: 'decontX_ratio' } },
    ],
  },
  normalized: {
    valueOf: normalizedOf,
    // A value of every protein in every cell: dense, whatever the counts are stored as.
    storedAs: () => 'dense',
    elements: ({ cells, of, own }) => [
      { slot: 'obs', key: 'dsb_noise', modality: own, role: 'final', column: { kind: 'numbers', values: Float32Array.from(cells, noiseOf) } },
      ...Object.entries({ dsb_mean: [Float64Array, meanOf], dsb_sd: [Float64Array, spreadOf], dsb_slope: [Float32Array, slopeOf] }).map(([key, [Type, valueOf]]) => (
        { slot: 'var', key, modality: own, role: 'final', column: { kind: 'numbers', values: Type.from({ length: GENES }, (_, gene) => valueOf(gene)) } })),
      { slot: 'layers', key: LAYER, modality: own, role: 'final', matrix: { of, mean: 'dsb_mean', sd: 'dsb_sd', slope: 'dsb_slope', noise: 'dsb_noise' } },
    ],
  },
};

/**
 * The two twins: `stored` with the layer `makes` in the file, `base`
 * without it, and the elements of the result that makes it.
 *
 * @param {{makes?: 'corrected'|'normalized', format?: 'csr'|'csc'|'dense', of?: {slot: string, key: string|null}, priority?: boolean, scope?: Uint32Array|null, modality?: boolean}} [described] -
 *   `of`: the matrix of counts the layer is made of; `modality`: everything is the proteins', measured on every other cell
 */
function twinsOf({ makes = 'corrected', format = 'csr', of = { slot: 'X', key: null }, priority = false, scope = null, modality = false } = {}) {
  const { valueOf, storedAs, elements } = MAKES[makes];
  const originals = priority ? priorityPositions(PRIORITY_SEED, N) : Uint32Array.from({ length: N }, (_, i) => i);
  // The rows the matrix has: the file's, or the modality's.
  const rows = modality ? Uint32Array.from({ length: N / 2 }, (_, i) => originals[i * 2]) : originals;
  const measured = new Set(rows);
  const cells = (scope ?? Uint32Array.from({ length: N }, (_, i) => i)).filter(p => measured.has(p));
  const inScope = new Set(cells);
  const names = Array.from(originals, p => `cell-${p}`);
  const geneFrame = dataFrame({ _index: strings(Array.from({ length: GENES }, (_, gene) => `G${gene}`)) });
  const counts = () => matrixOf(format, rows.length, (row, gene) => countOf(rows[row], gene));
  const object = (withLayer, obs, extra = {}) => annData({
    // Beside a layer of counts, X is their logarithm: a read of the wrong matrix shows.
    X: of.slot === 'X' ? counts() : matrixOf(format, rows.length, (row, gene) => Math.fround(Math.log1p(countOf(rows[row], gene)))),
    obs, var: geneFrame,
    layers: mapping({
      ...(of.slot === 'layers' ? { [of.key]: counts() } : {}),
      ...(withLayer ? { [LAYER]: matrixOf(storedAs(format), rows.length, (row, gene) => valueOf(rows[row], gene, p => inScope.has(p))) } : {}),
    }),
    ...extra,
  });
  const obs = dataFrame({ _index: strings(names), ...(priority ? { cellucid_original_position: array(originals, { dtype: '<u4' }) } : {}) }, { columnOrder: priority ? ['cellucid_original_position'] : [] });
  const uns = mapping(!priority ? {} : { cellucid: mapping({ priority: mapping({ seed: scalar(PRIORITY_SEED), specVersion: scalar(SUBSAMPLE_SPEC_VERSION), nObs: scalar(N) }) }) });
  const tree = withLayer => (!modality ? object(withLayer, obs, { uns }) : group({
    obs, uns, obsm: mapping({}), obsp: mapping({}),
    obsmap: group({ rna: array(Uint32Array.from({ length: N }, (_, row) => row + 1), { dtype: '<u4' }), prot: array(Uint32Array.from({ length: N }, (_, row) => (row % 2 === 0 ? row / 2 + 1 : 0)), { dtype: '<u4' }) }, {}),
    mod: group({
      rna: annData({ X: dense(new Float32Array(N * GENES).fill(1), [N, GENES]), obs: dataFrame({ _index: strings(names) }), var: geneFrame }),
      prot: object(withLayer, dataFrame({ _index: strings(Array.from(rows, p => `cell-${p}`)) })),
    }, { 'mod-order': ['rna', 'prot'] }),
  }, { 'encoding-type': 'MuData', 'encoding-version': '0.1.0', axis: 0 }));
  const own = modality ? 'prot' : null;
  const categories = Array.from({ length: CLUSTERS }, (_, cluster) => `c${cluster}`);
  return {
    stored: tree(true),
    base: tree(false),
    element: `${modality ? 'mod/prot/' : ''}layers/${LAYER}`,
    scope: cells.length === N ? null : cells,
    elements: elements({ cells, of, own, categories }),
  };
}

/** Both twins open in readers of their own, the computed one with its result mounted; `posts` hears what each worker posts before a reply. */
async function openTwins(t, twins, cellSubset = null) {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const opened = async tree => {
    const listener = { listen: () => {} };
    const { call } = await openFixture(t, 'twin', cellSubset, { post: message => listener.listen(message), source: pickedFolder(tree, 'twin.zarr') });
    return Object.assign(call, { listener });
  };
  const [stored, made] = [await opened(twins.stored), await opened(twins.base)];
  const digest = twins.scope === null ? null : cellSetDigest(N, twins.scope);
  const recipe = { method: 'made', params: {}, inputs: [], scope: { cells: digest, n: twins.scope?.length ?? N }, seed: 0, keys: {} };
  const request = { id: await sha256Hex(new TextEncoder().encode(canonicalJson(recipe))), code: resultCode(recipe.method), scope: digest === null ? { digest } : { digest, cells: twins.scope } };
  const claim = await made('computedClaim', request.id, request.code);
  request.elements = [];
  for (const element of twins.elements) {
    const { slot, key, modality, form, about } = await made('computedPut', claim.write, structuredClone(element));
    request.elements.push({ slot, key, modality, form, about });
  }
  await made('computedFinish', claim.write, { recipe, method: recipe.method });
  await made('mount', [request]);
  return { stored, made, request };
}

/** One traversal of a run's pass over `element`, as the matrix on its rows, with what the reader says of it. */
async function passOf(call, element, { scope, genes }) {
  const digest = scope === null ? null : (await call('defineScope', scope)).digest;
  const majors = await call('matrixPassMajors', element, { scope: digest, genes });
  const cut = cutOf(majors, 450);
  const wire = wireOf(cut, 1);
  const reader = streamReader(wire, (id, upTo) => call('streamFree', id, upTo));
  call.listener.listen = reader.post;
  const { entries } = await call('streamMatrix', element, { scope: digest, genes, plan: cut, traversals: 1, storeKey: majors.storeKey, hold: null, target: wire });
  const order = target('u32', majors.rows);
  await call('fillPassOrder', element, { scope: digest, target: order.handoff });
  const { orientation } = cut.integers;
  assert.ok(cut.integers.blocks > 1, 'the pass is of several blocks');
  return { entries, orientation, order: await order.taken(), matrix: passMatrixOf(reader.blocks, { orientation, rows: majors.rows, genes: majors.genes }) };
}

/** Every read of a matrix, by a name: what a reader answers of `element`, with what it posted on the way. */
const READS = {
  'one gene, as its cells arrive': async (call, element) => {
    const answers = [];
    for (const gene of [0, 2, 4, 9]) {
      const parts = [];
      call.listener.listen = message => { if (message?.event === 'partial') parts.push({ position: message.position, column: message.column, cells: message.cells }); };
      answers.push({ column: await call('getMatrixColumn', element, gene, null, null, true), parts });
    }
    return answers;
  },
  'several genes': (call, element) => call('getMatrixColumns', element, [7, 1, 2, 10]),
  'the entries of several genes': (call, element) => call('getMatrixColumnsSparse', element, [3, 0, 7]),
  // Without how long it took.
  'some genes in some cells': async (call, element, n) => ({ ...await call('getMatrixCellSubset', element, Uint32Array.from({ length: Math.floor(n / 3) }, (_, i) => i * 3 + 1), [8, 2, 1]), busyMs: null }),
  'whole cells': (call, element, n) => call('readMatrixRows', element, Uint32Array.of(0, 3, 19, 20, n - 1)),
  'a run\'s pass over every gene': (call, element) => passOf(call, element, { scope: null, genes: null }),
  'a run\'s pass over some genes in some cells': (call, element) => passOf(call, element, { scope: Uint32Array.from({ length: N }, (_, p) => p).filter(p => p % 6 !== 2 && p % 2 === 0), genes: Uint32Array.of(1, 2, 5, 6, 9) }),
};

const someCells = Uint32Array.from({ length: N }, (_, p) => p).filter(p => p % 3 !== 1);
const SUBSAMPLE = { mode: 'subsample', method: 'uniform', k: 400, seed: 7 };
const LAYER_OF_COUNTS = { slot: 'layers', key: 'counts' };
const DATASETS = [
  ['counts stored by cells', {}],
  ['counts stored by genes', { format: 'csc' }],
  ['dense counts', { format: 'dense' }],
  ['a layer of counts, read in some of its cells', { of: LAYER_OF_COUNTS }, SUBSAMPLE],
  ['counts stored by genes, made in some of the cells and read in some', { format: 'csc', scope: someCells }, SUBSAMPLE],
  ['a file in priority order, made in some of the cells', { format: 'csc', of: LAYER_OF_COUNTS, priority: true, scope: someCells }],
  ['a file in priority order stored by cells, read in some of them', { priority: true, scope: someCells }, SUBSAMPLE],
  ['a modality that measured every other cell', { modality: true, scope: someCells }],
  ['a modality stored by genes, read in some of its cells', { modality: true, format: 'csc', of: LAYER_OF_COUNTS }, SUBSAMPLE],
];
for (const [what, makes, datasets] of [
  ['counts without their ambient RNA are read as the layer a tool would have stored', 'corrected', DATASETS],
  ['proteins normalized by dsb are read as the matrix of them', 'normalized', DATASETS],
]) {
  for (const [name, described, cellSubset = null] of datasets) {
    test(`${what}: ${name}`, async t => {
      const twins = twinsOf({ makes, ...described });
      const { stored, made, request } = await openTwins(t, twins, cellSubset);
      const { nObs } = await made('probeMapping', { counts: false });
      for (const [read, ask] of Object.entries(READS)) {
        const expected = await ask(stored, twins.element, nObs);
        // Its pass goes the way the counts are stored; that of a dense matrix goes by cells.
        const byGenes = described.format === 'csc' && expected.orientation !== undefined ? { orientation: BY_GENES } : {};
        assert.deepEqual(await ask(made, twins.element, nObs), Array.isArray(expected) ? expected : { ...expected, ...byGenes }, read);
      }

      // Taken away it is gone, and a result that is not here is read by nobody.
      await made('mount', []);
      await assert.rejects(made('getMatrixColumn', twins.element, 0), 'no layer of that name');
      await made('mount', [{ ...request, id: 'f'.repeat(64) }]);
      for (const [read, ask] of Object.entries(READS)) await assert.rejects(ask(made, twins.element, nObs), { code: COMPUTED_NOT_MADE }, read);
    });
  }
}

test('a copy reads normalized proteins as a dense matrix, any band of cells and proteins, however the counts are stored', async t => {
  const by = {
    noise: async () => Float32Array.from({ length: N }, (_, p) => noiseOf(p)),
    proteins: async () => ({ mean: [2, 3, 4, 5].map(meanOf), sd: [2, 3, 4, 5].map(spreadOf), slope: [2, 3, 4, 5].map(slopeOf) }),
  };
  const every = () => true;
  for (const format of ['csr', 'csc', 'dense']) {
    const names = length => dataFrame({ _index: strings(Array.from({ length }, (_, at) => `${at}`)) });
    // The proteins stored among other features (a 10x file's), or alone.
    const { reader } = await openReader(annData({ X: matrixOf(format, N, format === 'dense' ? (p, at) => countOf(p, at + 2) : countOf), obs: names(N), var: names(GENES) }));
    t.after(() => reader.close());
    const stored = reader.storedRoot().get('X');
    const node = format === 'dense'
      ? normalizedMatrix(stored, { path: '/layers/dsb', by: { ...by, proteins: async () => ({ mean: Array.from({ length: GENES }, (_, at) => meanOf(at + 2)), sd: Array.from({ length: GENES }, (_, at) => spreadOf(at + 2)), slope: Array.from({ length: GENES }, (_, at) => slopeOf(at + 2)) }) } })
      : normalizedMatrix(columnWindowMatrix(stored, { start: 2, count: 4, path: '/X' }), { path: '/layers/dsb', by });
    assert.deepEqual(node.shape, [N, format === 'dense' ? GENES : 4], format);
    for (const [[r0, r1], [c0, c1]] of [[[0, N], [0, 4]], [[0, 1], [0, 4]], [[211, 503], [1, 3]], [[N - 2, N], [3, 4]], [[40, 40], [0, 4]]]) {
      const expected = Float32Array.from({ length: (r1 - r0) * (c1 - c0) }, (_, at) => normalizedOf(r0 + Math.floor(at / (c1 - c0)), c0 + 2 + (at % (c1 - c0)), every));
      assert.deepEqual(await node.read([[r0, r1], [c0, c1]]), expected, `${format}: cells ${r0} to ${r1}, proteins ${c0} to ${c1}`);
    }
  }
});

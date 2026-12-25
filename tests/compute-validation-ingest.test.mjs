/**
 * The method `ingest` ("Reference mapping"; `assets/js/app/compute/methods/ingest.js`,
 * `kernels/ingest.js`), run whole through its chain in one thread
 * (`helpers/compute-inline.mjs`), the reference's side of its plan given as
 * the plan hands it (`shape.reference`, the basis's parts):
 *
 * - **Its rules.** The genes matched by id (a version left out) or by name
 *   (upper-cased), whichever shares more of the basis; a key held twice
 *   drops its genes; the refusals, in the method's words.
 * - **The exact case** (a query that is the reference: planted cells, and
 *   Pancreas's first 1,000): each cell's nearest reference cell is itself,
 *   at distance 0, in the run's exact search of its projection; its label
 *   is the vote of its neighbours an independent count makes of those
 *   lists (so the reference's coordinates are that projection); and, on Pancreas's stored UMAP, it lands among its own
 *   neighbours: the median cell moves less than the median distance from a
 *   cell to its k-th neighbour on the embedding (developer doc 40, reference mapping).
 * - **Against scanpy's `tl.ingest`** on Pancreas split in two
 *   (`fixtures/compute/ingest-reference/`, `scripts/generate-ingest-reference.py`):
 *   on scanpy's own components of the reference and its stored UMAP, the
 *   labels' accuracy is at least that of scanpy's vote over the exact
 *   neighbours of its projection (what its approximate search stands for),
 *   and the placement's two measures (the neighbourhood kept, the labels
 *   around each placed cell) at least scanpy's lowest of five seeds, the
 *   reference's own ceiling on its embedding beside them.
 * - **What the plan reads of the reference's records**: the placement's
 *   curve from the record the UMAP method names for the embedding's key
 *   (`X_umap_2`'s is `umap_2`), the default curve for another method's; the
 *   neighbours left to Automatic, the `n_neighbors` its graph records, else
 *   15.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { diagnosticsOf } from '../assets/js/app/compute/diagnostic-marks.js';
import { diagnosticOf } from '../assets/js/app/compute/diagnostics.js';
import { INGEST_KERNEL, sharedGenes } from '../assets/js/app/compute/kernels/ingest.js';
import { keysAt, outputsOf, refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { INGEST } from '../assets/js/app/compute/methods/ingest.js';
import { priceLine } from '../assets/js/app/compute/ui/family-row.js';
import { specOfRead } from '../assets/js/data/kept/computed-format.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { removeComputedResults } from '../assets/js/data/kept/computed-results.js';
import { readHandoff } from '../assets/js/numerics/engine/handoff.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { SET_SEARCH } from '../assets/js/numerics/programs/set-search.js';
import { umapCurve } from '../assets/js/numerics/programs/umap-layout.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { array, categorical, dense, mapping, minimalAnnData, sparse, stringFrame } from './helpers/anndata-store.mjs';
import { computeInline, kernels } from './helpers/compute-inline.mjs';
import { openComputePage, readElement, referencesOf } from './helpers/compute-page.mjs';
import { datasetReader, readCodes, readPass, readRows } from './helpers/dataset-folder.mjs';
import { exampleEntry } from './helpers/kernel-examples.mjs';
import { passMatrixOf } from './helpers/matrix-pass.mjs';
import { pickedFolder } from './helpers/mounted-twins.mjs';
import { cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { wholeDownloadWhat } from '../assets/js/data/whole-download.js';
import { INGEST_NEIGHBORS } from '../assets/js/app/compute/kernels/facts/ingest.js';

const FIXTURES = new URL('./fixtures/compute/ingest-reference/', import.meta.url);
const PANCREAS = JSON.parse(readFileSync(new URL('pancreas.json', FIXTURES), 'utf8'));
const arrayOf = ({ file, shape }) => {
  const bytes = readFileSync(new URL(file, FIXTURES));
  const values = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  assert.equal(values.length, shape.reduce((a, b) => a * b, 1), `${file} holds its shape`);
  return values;
};

/** The centring of scanpy's ingest, the cells' own means: what its results are held to is asked with it by name. */
const SCANPY = Object.freeze({ center: 'query' });
/** The reference's components, which its form lists and Automatic reads the first of. */
const BASIS = INGEST.inputs.find(input => input.role === 'basis');

/** The run of `ingest` on a given shape and inputs, with options over the defaults; its elements by output role. */
async function mapped(of, params = {}) {
  const entry = exampleEntry(INGEST, { name: 'a run', params, run: () => of });
  const [made] = await computeInline([entry]);
  assert.equal(made.ended, null);
  const roles = outputsOf(INGEST, { ...INGEST.options.defaults(), ...params, ...entry.resolved.params }).map(output => output.role);
  return { entry, summary: made.summary, element: Object.fromEntries(roles.map((role, at) => [role, made.elements[at]])) };
}

/** A matrix of counts of the rows `rows` of a CSR's. */
function rowsOf({ indptr, indices, data, genes }, rows) {
  const ptr = [0];
  const at = [];
  const values = [];
  for (const row of rows) {
    for (let e = indptr[row]; e < indptr[row + 1]; e++) {
      at.push(indices[e]);
      values.push(data[e]);
    }
    ptr.push(at.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [rows.length, genes], indptr: ptr, indices: at, data: values });
}

/** The rows `rows` of an array of rows of `width`. */
const pick = (values, width, rows) => {
  const out = new values.constructor(rows.length * width);
  rows.forEach((row, at) => out.set(values.subarray(row * width, (row + 1) * width), at * width));
  return out;
};

/** Each query row's `k` nearest rows of `points`, by float64 Euclidean distance, ties to the smaller index; `self` leaves row i of a query out where it is row i of the points. */
function nearest(points, queries, width, k, { self = false } = {}) {
  const n = points.length / width;
  const m = queries.length / width;
  const lists = new Int32Array(m * k);
  const distances = new Float64Array(n);
  const order = new Int32Array(n);
  for (let q = 0; q < m; q++) {
    for (let p = 0; p < n; p++) {
      let sum = 0;
      for (let j = 0; j < width; j++) {
        const delta = queries[q * width + j] - points[p * width + j];
        sum += delta * delta;
      }
      distances[p] = self && p === q ? Infinity : sum;
      order[p] = p;
    }
    order.sort((a, b) => distances[a] - distances[b] || a - b);
    lists.set(order.subarray(0, k), q * k);
  }
  return lists;
}

/** The category most of a list's rows carry (codes below 0 carry none), ties to the smaller code; −1 where none does. */
function voteOf(lists, row, k, codes) {
  const votes = new Map();
  for (let at = row * k; at < (row + 1) * k; at++) {
    const code = codes[lists[at]];
    if (code >= 0) votes.set(code, (votes.get(code) ?? 0) + 1);
  }
  let best = -1;
  for (const [code, count] of votes) if (best < 0 || count > votes.get(best) || (count === votes.get(best) && code < best)) best = code;
  return best;
}

/**
 * Planted counts of `cells` cells in `groups` groups over `genes` genes,
 * each group its own ten genes high; the basis random over every other
 * gene; labels by group (one cell in 13 none); an embedding of each
 * group's centre and some noise. The query is the reference.
 */
function plantedSelf(rng, { cells = 300, genes = 60, groups = 4, components = 6 } = {}) {
  const ptr = [0];
  const at = [];
  const values = [];
  const group = Int32Array.from({ length: cells }, (_, cell) => cell % groups);
  for (let cell = 0; cell < cells; cell++) {
    for (let gene = 0; gene < genes; gene++) {
      const high = Math.floor(gene / 10) === group[cell];
      if (rng.unit() > (high ? 0.9 : 0.4)) continue;
      at.push(gene);
      values.push(1 + rng.below(high ? 20 : 4));
    }
    ptr.push(at.length);
  }
  const matrix = inMemoryMatrix({ format: 'csr', shape: [cells, genes], indptr: ptr, indices: at, data: values });
  const rows = Int32Array.from({ length: genes }, (_, gene) => gene).filter(gene => gene % 2 === 0);
  const loadings = new Float64Array(genes * components);
  for (const gene of rows) for (let j = 0; j < components; j++) loadings[gene * components + j] = rng.unit() - 0.5;
  const codes = Int32Array.from(group, (code, cell) => (cell % 13 === 5 ? -1 : code));
  const embedding = Float32Array.from({ length: cells * 2 }, (_, at) => 4 * group[at >> 1] * (at & 1 ? -1 : 1) + rng.unit() - 0.5);
  return { matrix, rows, loadings, components, codes, categories: Array.from({ length: groups }, (_, code) => `group ${code}`), embedding };
}

/** The shape and inputs of a run whose query is the reference `of`, or the rows of it `cells`. */
function selfRun(of, cells = null) {
  const { matrix, rows, loadings, components, codes, categories, embedding } = of;
  const ids = Array.from({ length: matrix.genes }, (_, gene) => `GENE${gene}`);
  const expressionOf = each => ({ genes: each.genes, selected: each.genes, entries: each.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' });
  const expression = expressionOf(matrix);
  const query = cells === null ? matrix : rowsOf({ ...matrix.byRows, data: matrix.byRows.values, genes: matrix.genes }, cells);
  return {
    shape: {
      cells: query.rows, target_sum: 1e4, totals: { source: 'summed' }, expression: expressionOf(query), genes: { ids, names: null },
      reference: {
        cells: matrix.rows, target_sum: 1e4, totals: { source: 'summed' }, expression, genes: { ids, names: null },
        labelings: { 'labels.0': { key: 'cell_type', categories: categories.length } },
        embeddings: { embedding: { key: 'X_umap', dims: 2 } },
        decompositions: { basis: { key: 'X_pca', origin: 'stored', components, zeroCenter: true, scale: false, values: null, genes: { ids, names: null }, rows } },
      },
    },
    inputs: {
      matrix: { key: null, parts: { matrix: query } },
      reference_matrix: { key: null, parts: { matrix } },
      basis: { key: 'X_pca', parts: { loadings } },
      'labels.0': { key: 'cell_type', parts: { codes }, answers: { codes: { categories } } },
      embedding: { key: 'X_umap', parts: { values: embedding } },
    },
  };
}

/**
 * The exact case on `of`: the run's exact search of the query's projection
 * among the reference's coordinates (`[projection; projection]`, the
 * latent its chain stacks, where the two projections are one to the bit)
 * finds each cell itself first, at distance 0; the run's labels are an
 * independent vote over those lists, which they are only where the
 * reference's coordinates are that projection; and the median cell's move
 * from its own place.
 */
async function exactCase(of, k) {
  const projected = await mapped(selfRun(of), { n_neighbors: k });
  const scores = projected.element.projection.array.values;
  const n = of.matrix.rows;
  const K = of.components;
  // The run's exact search of the query's rows among the reference's, as its chain lays it out.
  const latent = new Float32Array(2 * n * K);
  latent.set(scores, 0);
  latent.set(scores, n * K);
  const { outputs } = runInline(SET_SEARCH, { params: { d: K, k, sizes: [n], queries: n }, inputs: { latent, order: new Int32Array(0) }, kernels: kernels() });
  for (let cell = 0; cell < n; cell++) {
    assert.equal(outputs.knnDistances[cell * k], 0, `cell ${cell} is at distance 0 from its first neighbour`);
    assert.equal(outputs.knnIndices[cell * k], cell, `cell ${cell}'s first neighbour is itself`);
  }
  const codes = projected.element['labels.0'].column.codes;
  let differing = 0;
  for (let cell = 0; cell < n; cell++) if (codes[cell] !== voteOf(outputs.knnIndices, cell, k, of.codes)) differing++;
  assert.equal(differing, 0, 'each label is the vote of its neighbours an independent count makes');
  const placed = projected.element.placement.array.values;
  const moved = Float64Array.from({ length: n }, (_, cell) => Math.hypot(placed[2 * cell] - of.embedding[2 * cell], placed[2 * cell + 1] - of.embedding[2 * cell + 1])).sort();
  const own = nearest(of.embedding, of.embedding, 2, k, { self: true });
  const radius = Float64Array.from({ length: n }, (_, cell) => {
    const far = own[cell * k + k - 1];
    return Math.hypot(of.embedding[2 * far] - of.embedding[2 * cell], of.embedding[2 * far + 1] - of.embedding[2 * cell + 1]);
  }).sort();
  return { placed, moved: moved[n >> 1], radius: radius[n >> 1], summary: projected.summary };
}

test('ingest is the method whose kernel this file validates', () => {
  assert.equal(INGEST.kernel, INGEST_KERNEL);
});

test('ingest: the genes are matched by id or by name, whichever shares more of the basis, a key held twice dropping its genes', () => {
  const reference = { ids: ['ENSG01.4', 'ENSG02.1', 'ENSG03', 'ENSG04', 'ENSG05'], names: ['A', 'B', 'C', 'D', 'D'] };
  // By id, a version left out on either side, upper-cased.
  const byId = sharedGenes({ reference, query: { ids: ['ensg03', 'ENSG01.9', 'ENSG02'], names: null }, rows: [0, 1, 2, 3] });
  assert.deepEqual({ ...byId, at: Array.from(byId.at) }, { match: 'ids', at: [2, 0, 1], basis: 4, shared: 3, twice: [] });
  // By name, where more genes share a name; a name twice on the reference's side drops both of its genes.
  const byName = sharedGenes({ reference, query: { ids: ['X1', 'X2', 'X3', 'ENSG01'], names: ['c', 'b', 'd', 'zz'] }, rows: null });
  assert.deepEqual({ ...byName, at: Array.from(byName.at) }, { match: 'names', at: [2, 1, -1, -1], basis: 5, shared: 2, twice: [3, 4] });
  // A tie goes to the ids; a query's name twice drops its genes too; a gene outside the basis is never matched.
  const tie = sharedGenes({ reference, query: { ids: ['ENSG02', 'Q2', 'Q3'], names: ['b', 'a', 'a'] }, rows: [0, 1] });
  assert.deepEqual({ ...tie, at: Array.from(tie.at) }, { match: 'ids', at: [1, -1, -1], basis: 2, shared: 1, twice: [] });
});

test('ingest: its keys are scanpy\'s, each labeling carried under its own key, its confidence beside it whatever key the label takes', () => {
  const params = { ...INGEST.options.defaults(), labels: ['cell_type'], embedding: 'X_umap' };
  assert.deepEqual(keysAt(INGEST, { params }).written, { 'labels.0': 'cell_type', 'confidence.0': 'cell_type_confidence', projection: 'X_pca', placement: 'X_umap', record: 'ingest' });
  assert.deepEqual(keysAt(INGEST, { params, number: 2 }).written, { 'labels.0': 'cell_type_2', 'confidence.0': 'cell_type_2_confidence', projection: 'X_pca_2', placement: 'X_umap_2', record: 'ingest_2' });
  // A label of a modality's field is written under a name a store holds: the confidence follows that name.
  const { written } = keysAt(INGEST, { params: { ...params, labels: ['rna:cell_type', 'cell_type'] } });
  assert.equal(written['confidence.0'], `${written['labels.0']}_confidence`);
  assert.equal(written['labels.1'], 'cell_type');
  assert.notEqual(written['labels.0'], written['labels.1'], 'two labelings, two keys');
});

test('ingest: its refusals, in its words', () => {
  const of = selfRun(plantedSelf(makeStream(3)));
  const refused = (change, params = {}) => {
    const run = structuredClone(of.shape);
    change(run.reference);
    try {
      INGEST_KERNEL.resolve({ ...INGEST.options.defaults(), ...params }, run);
    } catch (error) {
      assert.ok(error instanceof KernelRefusal, error.message);
      return { code: error.code, words: refusalSentence(INGEST, error) };
    }
    return null;
  };
  assert.equal(refused(reference => { reference.decompositions.basis.values = 'pearson_residuals'; }).code, 'pearson');
  assert.equal(refused(reference => { reference.labelings = {}; reference.embeddings.embedding = null; }).code, 'no-labels-no-embedding');
  assert.match(refused(reference => { reference.embeddings.embedding.dims = 4; }).words, /X_umap.*4 columns/);
  assert.match(refused(reference => { reference.decompositions.basis.genes = { ids: reference.genes.ids.map(id => `OTHER${id}`), names: null }; }).words, /share none of the 30 genes/);
  // The reference's own matrix read on genes its components hold no row of: it has no coordinates.
  const own = refused(reference => { reference.genes = { ids: reference.genes.ids.map(id => `OTHER${id}`), names: null }; });
  assert.equal(own.code, 'no-own-genes');
  assert.match(own.words, /none of the 30 genes/);
  assert.match(refused(reference => { reference.expression = null; }).words, /no expression matrix/);
  // Neither labels nor an embedding is no refusal while one of them is read.
  assert.equal(refused(reference => { reference.labelings = {}; }), null);
});

test('ingest: a query that is the reference (planted): bit-identical projections, itself first, the vote over its lists', async () => {
  // Where it lands is held on Pancreas, whose stored UMAP is a layout of its cells: the planted embedding is none.
  const { placed, summary } = await exactCase(plantedSelf(makeStream(7)), 9);
  assert.ok(placed.every(Number.isFinite), 'every cell is placed');
  assert.equal(summary.left_out, 0);
  assert.equal(summary.shared, 30);
});

/** A typed array's bytes, to compare two results bit for bit. */
const bitsOf = values => Buffer.from(values.buffer, values.byteOffset, values.byteLength);

/** `run` carrying the labelings `carried` of the reference, in that order (`[key, codes, categories]` each), as its plan hands them. */
function carrying(run, carried) {
  const labelings = Object.fromEntries(carried.map(([key, , categories], at) => [`labels.${at}`, { key, categories: categories.length }]));
  const inputs = Object.fromEntries(carried.map(([key, codes, categories], at) => [`labels.${at}`, { key, parts: { codes }, answers: { codes: { categories } } }]));
  const rest = Object.fromEntries(Object.entries(run.inputs).filter(([role]) => !role.startsWith('labels.')));
  return { shape: { ...run.shape, reference: { ...run.shape.reference, labelings } }, inputs: { ...rest, ...inputs } };
}

test('ingest: cells of one type of the reference are mapped as they are among all of its types: centred by its means each lies where it lies there, to the bit; centred by their own, as scanpy centres them, they are moved to where all types meet', async t => {
  const of = plantedSelf(makeStream(5), { cells: 400, components: 12 });
  const K = of.components;
  const typed = Int32Array.from({ length: of.matrix.rows }, (_, cell) => cell).filter(cell => cell % 4 === 1);
  const labelled = typed.filter(cell => of.codes[cell] >= 0);
  const all = await mapped(selfRun(of), { n_neighbors: 9 });
  const run = await mapped(selfRun(of, typed), { n_neighbors: 9 });
  assert.equal(run.entry.resolved.params.means, 'reference', 'the means a run takes off unless asked otherwise');
  const bits = values => Buffer.from(values.buffer, values.byteOffset, values.byteLength);
  const rowsAt = (element, width) => pick(element.array.values, width, typed);
  assert.ok(bits(run.element.projection.array.values).equals(bits(rowsAt(all.element.projection, K))), 'the projection of each cell');
  const codes = run.element['labels.0'].column.codes;
  assert.deepEqual(Array.from(codes), Array.from(typed, cell => all.element['labels.0'].column.codes[cell]), 'the label of each cell');
  const right = answered => typed.reduce((sum, cell, at) => sum + (of.codes[cell] >= 0 && answered[at] === of.codes[cell] ? 1 : 0), 0) / labelled.length;
  // The planted types overlap a little: by the reference's means most cells are given their own type, by their own most
  // are not.
  const byOwn = await mapped(selfRun(of, typed), { ...SCANPY, n_neighbors: 9 });
  assert.equal(byOwn.entry.resolved.params.means, 'query');
  const shares = [right(codes), right(byOwn.element['labels.0'].column.codes)];
  t.diagnostic(`cells given their own type: ${shares.join(' by the reference\'s means, ')} by their own`);
  assert.ok(shares[0] > 0.5 && shares[1] < 0.5, `cells given their own type: ${shares.join(' by the reference\'s means, ')} by their own`);
});

test('ingest: the share of the cells outside the reference is that of an independent count, farther than 99 in 100 of its own cells from their nearest others; from half of them on the result says so', async () => {
  const of = plantedSelf(makeStream(3));
  const { matrix, components: d } = of;
  const cells = matrix.rows;
  const k = 7;
  const reference = (await mapped(selfRun(of), { n_neighbors: k })).element.projection.array.values;
  // Cells measured otherwise: their counts all lie on the genes one component weighs up, as no cell of the reference's do.
  const up = Array.from(of.rows).filter(gene => of.loadings[gene * d] > 0.1);
  const moved = share => {
    const { indptr, indices, values } = matrix.byRows;
    const [ptr, at, counts] = [[0], [], []];
    for (let cell = 0; cell < cells; cell++) {
      if (cell < cells * share) for (const gene of up) at.push(gene), counts.push(5 + ((cell + gene) % 9));
      else for (let entry = indptr[cell]; entry < indptr[cell + 1]; entry++) at.push(indices[entry]), counts.push(values[entry]);
      ptr.push(at.length);
    }
    const run = selfRun(of);
    run.inputs.matrix.parts.matrix = inMemoryMatrix({ format: 'csr', shape: [cells, matrix.genes], indptr: ptr, indices: at, data: counts });
    return run;
  };
  const kth = (scores, cell, rank) => Array.from({ length: cells }, (_, other) => {
    let sum = 0;
    for (let j = 0; j < d; j++) sum += (scores[cell * d + j] - reference[other * d + j]) ** 2;
    return sum;
  }).sort((left, right) => left - right)[rank - 1];
  // A cell of the reference is its own nearest: its k-th other is the one after.
  const bound = Array.from({ length: cells }, (_, cell) => kth(reference, cell, k + 1)).sort((left, right) => left - right)[Math.floor(0.99 * cells)];
  for (const [share, said] of [[0, false], [0.3, false], [1, true]]) {
    const { summary, element } = await mapped(moved(share), { n_neighbors: k });
    const scores = element.projection.array.values;
    const outside = Array.from({ length: cells }, (_, cell) => kth(scores, cell, k)).filter(distance => distance > bound).length / cells;
    assert.ok(Math.abs(summary.share_outside - outside) <= 1 / cells, `${share} moved: ${summary.share_outside} reported, ${outside} counted`);
    assert.equal(outside >= 0.5, said, `${share} moved: ${outside} outside`);
    assert.equal(INGEST.notes(summary).length - INGEST.notes({ ...summary, share_outside: 0 }).length, said ? 1 : 0, `${share} moved`);
  }
});

test('ingest: labels the nearest cells disagree on are said, as the subtypes of a type none of its genes tell apart, and not where the type is carried; with cells outside the reference too it is one line, the confidence first', async () => {
  const of = plantedSelf(makeStream(7), { groups: 2, components: 25 });
  const run = selfRun(of);
  const draws = makeStream(9);
  const types = ['cell_type', of.codes, of.categories];
  // Each type in three at random: as close as subtypes can be.
  const subtypes = ['subtype', Int32Array.from(of.codes, code => (code < 0 ? -1 : 3 * code + draws.below(3))), of.categories.flatMap(name => ['a', 'b', 'c'].map(part => `${name} ${part}`))];
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const meansOf = async labelings => {
    const { summary, element } = await mapped(carrying(run, labelings), { n_neighbors: 9, labels: labelings.map(([key]) => key) });
    return { summary, means: labelings.map((_, at) => mean(Array.from(element[`confidence.${at}`].column.values).filter(value => !Number.isNaN(value)))) };
  };
  // What a result says over one whose labels are sure and whose cells lie in the reference; and the numbers it says.
  const said = summary => {
    const silent = INGEST.notes({ ...summary, share_outside: 0, confidence_mean: summary.confidence_mean.map(() => 1) });
    return INGEST.notes(summary).filter(note => !silent.includes(note));
  };
  const numbers = note => (note.match(/\d+(\.\d+)?/g) ?? []).map(Number);
  const sure = await meansOf([types]);
  assert.ok(sure.means[0] >= 0.8, `the types: ${sure.means[0]}`);
  assert.deepEqual(said(sure.summary), []);
  for (const [what, labelings, at] of [['the subtypes alone', [subtypes], 0], ['the types and the subtypes', [types, subtypes], 1]]) {
    const { summary, means } = await meansOf(labelings);
    assert.ok(means[at] < 0.8, `${what}: ${means[at]}`);
    const [note, ...others] = said(summary);
    assert.deepEqual(others, [], what);
    assert.ok(Math.abs(numbers(note)[0] - means[at]) <= 0.005 + 1e-6, `${what}: ${means[at]} counted, said: ${note}`);
    const both = said({ ...summary, share_outside: 0.98 });
    assert.equal(both.length, 1, what);
    assert.equal(numbers(both[0])[0], numbers(note)[0], `${what}: ${both[0]}`);
    assert.ok(numbers(both[0]).includes(98), `${what}: ${both[0]}`);
  }
  // A mean just under the bar never reads as the bar; a labeling no cell was given a label of has no confidence to say.
  assert.ok(numbers(said({ ...sure.summary, confidence_mean: [0.7999] })[0])[0] < 0.8);
  assert.deepEqual(said({ ...sure.summary, confidence_mean: [0], voted: [0] }), []);
});

test('ingest: two labelings carried by one search, each voted on its own: each the vote of the same lists over its own codes, bit for bit the run that carries it alone, the projection and placement those of a run of one', async () => {
  const of = plantedSelf(makeStream(7));
  const run = selfRun(of);
  const k = 9;
  // A coarse level of the cell types: each type's half, a cell of none of none.
  const coarseCodes = Int32Array.from(of.codes, code => (code < 0 ? -1 : code % 2));
  const types = ['cell_type', of.codes, of.categories];
  const coarse = ['coarse', coarseCodes, ['even', 'odd']];
  for (const weigh of ['uniform', 'membership']) {
    const params = { n_neighbors: k, weigh };
    const both = await mapped(carrying(run, [types, coarse]), { ...params, labels: ['cell_type', 'coarse'] });
    const typesAlone = await mapped(carrying(run, [types]), { ...params, labels: ['cell_type'] });
    const coarseAlone = await mapped(carrying(run, [coarse]), { ...params, labels: ['coarse'] });
    const what = `${weigh}`;
    assert.deepEqual(both.entry.resolved.params.labels, ['cell_type', 'coarse'], `${what}: the recipe names both, in order`);
    for (const [role, alone] of [['0', typesAlone], ['1', coarseAlone]]) {
      assert.deepEqual(Array.from(both.element[`labels.${role}`].column.codes), Array.from(alone.element['labels.0'].column.codes), `${what}: labeling ${role}'s labels`);
      assert.deepEqual(both.element[`labels.${role}`].column.categories, alone.element['labels.0'].column.categories, `${what}: labeling ${role}'s categories`);
      assert.ok(bitsOf(both.element[`confidence.${role}`].column.values).equals(bitsOf(alone.element['confidence.0'].column.values)), `${what}: labeling ${role}'s confidence`);
      for (const key of ['voted', 'unlabelled', 'votes_tied', 'confidence_mean', 'share_under_half']) {
        assert.equal(both.summary[key][Number(role)], alone.summary[key][0], `${what}: labeling ${role}'s ${key}`);
      }
    }
    for (const role of ['projection', 'placement']) assert.ok(bitsOf(both.element[role].array.values).equals(bitsOf(typesAlone.element[role].array.values)), `${what}: the ${role}`);
    assert.deepEqual(both.element.record.value.labels, { cell_type: 'cell_type', coarse: 'coarse' }, `${what}: the record names each key and the reference's`);
    if (weigh !== 'uniform') continue;
    // Each labeling the vote of the run's own exact lists over its codes, which an independent count makes.
    const scores = both.element.projection.array.values;
    const n = of.matrix.rows;
    const latent = new Float32Array(2 * n * of.components);
    latent.set(scores, 0);
    latent.set(scores, n * of.components);
    const { outputs } = runInline(SET_SEARCH, { params: { d: of.components, k, sizes: [n], queries: n }, inputs: { latent, order: new Int32Array(0) }, kernels: kernels() });
    for (const [role, codes] of [['0', of.codes], ['1', coarseCodes]]) {
      const made = both.element[`labels.${role}`].column.codes;
      let differing = 0;
      for (let cell = 0; cell < n; cell++) if (made[cell] !== voteOf(outputs.knnIndices, cell, k, codes)) differing++;
      assert.equal(differing, 0, `labeling ${role}: each label is the vote of its neighbours an independent count makes`);
    }
  }
});

test('ingest: the same two labelings give the same bits run after run, and in either order each its own', async () => {
  const of = plantedSelf(makeStream(5));
  const run = selfRun(of);
  const coarseCodes = Int32Array.from(of.codes, code => (code < 0 ? -1 : code % 2));
  const types = ['cell_type', of.codes, of.categories];
  const coarse = ['coarse', coarseCodes, ['even', 'odd']];
  const params = { n_neighbors: 7, weigh: 'membership' };
  const first = await mapped(carrying(run, [types, coarse]), { ...params, labels: ['cell_type', 'coarse'] });
  const again = await mapped(carrying(run, [types, coarse]), { ...params, labels: ['cell_type', 'coarse'] });
  const swapped = await mapped(carrying(run, [coarse, types]), { ...params, labels: ['coarse', 'cell_type'] });
  for (const role of ['labels.0', 'labels.1']) assert.deepEqual(Array.from(again.element[role].column.codes), Array.from(first.element[role].column.codes), role);
  for (const role of ['confidence.0', 'confidence.1']) assert.ok(bitsOf(again.element[role].column.values).equals(bitsOf(first.element[role].column.values)), role);
  for (const [mine, theirs] of [['0', '1'], ['1', '0']]) {
    assert.deepEqual(Array.from(swapped.element[`labels.${theirs}`].column.codes), Array.from(first.element[`labels.${mine}`].column.codes), `labeling ${mine}, carried at ${theirs}`);
    assert.ok(bitsOf(swapped.element[`confidence.${theirs}`].column.values).equals(bitsOf(first.element[`confidence.${mine}`].column.values)), `confidence ${mine}, carried at ${theirs}`);
  }
});

/** Whether two runs made the same labels, confidence, projection and placement, bit for bit. */
function sameMapping(a, b, what) {
  assert.deepEqual(Array.from(a.element['labels.0'].column.codes), Array.from(b.element['labels.0'].column.codes), `${what}: the labels`);
  for (const [role, part] of [['confidence.0', 'column'], ['projection', 'array'], ['placement', 'array']]) {
    assert.ok(bitsOf(a.element[role][part].values).equals(bitsOf(b.element[role][part].values)), `${what}: the ${role}`);
  }
}

test('ingest: the loadings are matched to each matrix by the genes of the axis they are stored on, never by position: a reference matrix read on more genes than they hold (scanpy\'s raw), or on the same genes in another order, maps as one read on their own genes, by the means and divisors of those genes; a gene that either matrix lacks has no part in either projection', async () => {
  const of = plantedSelf(makeStream(7));
  const cells = Array.from({ length: 90 }, (_, cell) => 3 * cell);
  const { components } = of;
  const marked = new Set(of.rows);
  for (const [centring, scale] of [['reference', false], ['query', false], ['reference', true]]) {
    const run = selfRun(of, cells);
    run.shape.reference.decompositions.basis.scale = scale;
    const asked = { center: centring, n_neighbors: 9 };
    const own = await mapped(run, asked);
    const { ids } = run.shape.reference.genes;
    /** The matrix's genes, those of `lacks` (positions) under names of no other gene. */
    const without = lacks => ({ ids: ids.map((id, gene) => (lacks.includes(gene) ? `ELSEWHERE${gene}` : id)), names: null });
    /**
     * The run with its loadings stored on the matrix's genes `order` (positions among them), in that order;
     * `referenceLacks`, `queryLacks`: genes the reference's matrix does not hold, or the query's.
     */
    const storedOn = (order, { referenceLacks = [], queryLacks = [] } = {}) => {
      const loadings = new Float64Array(order.length * components);
      order.forEach((gene, row) => loadings.set(of.loadings.subarray(gene * components, (gene + 1) * components), row * components));
      const rows = Int32Array.from(order.flatMap((gene, row) => (marked.has(gene) ? [row] : [])));
      const basis = { ...run.shape.reference.decompositions.basis, genes: { ids: order.map(gene => ids[gene]), names: null }, rows };
      const reference = { ...run.shape.reference, decompositions: { basis }, genes: without(referenceLacks) };
      return mapped({ shape: { ...run.shape, genes: without(queryLacks), reference }, inputs: { ...run.inputs, basis: { key: 'X_pca', parts: { loadings } } } }, asked);
    };
    const what = `centred by the ${centring}'s means${scale ? ', scaled' : ''}`;
    // Only the genes the components are of, last first: the matrix's axis holds twice as many.
    const reversed = Array.from(of.rows).reverse();
    sameMapping(await storedOn(reversed), own, `${what}: loadings of fewer genes than the matrix`);
    // Every gene of the matrix, in the other order.
    sameMapping(await storedOn(ids.map((_, gene) => ids.length - 1 - gene)), own, `${what}: loadings of the same genes in another order`);
    // Component genes a matrix does not hold: the mapping on components that never held them, on both sides.
    for (const [side, lacks] of [['the reference\'s matrix lacks', { referenceLacks: [reversed[4]] }], ['the cells lack', { queryLacks: reversed.slice(0, 9) }],
      ['either lacks', { referenceLacks: [reversed[4]], queryLacks: reversed.slice(6, 12) }]]) {
      const gone = Object.values(lacks).flat();
      const lacking = await storedOn(reversed, lacks);
      assert.deepEqual([lacking.summary.basis_genes, lacking.summary.shared, lacking.summary.left_out], [reversed.length, reversed.length - gone.length, gone.length], `${what}: ${side}`);
      sameMapping(lacking, await storedOn(reversed.filter(gene => !gone.includes(gene))), `${what}: genes ${side}`);
    }
  }
});

test('ingest: the total both sides are normalized to is in its recipe and its scanpy lines whenever either side is normalized, the reference\'s alone included', () => {
  const resolvedAt = (target, { queryCounts }) => {
    const { shape } = selfRun(plantedSelf(makeStream(3)));
    const query = { ...shape, target_sum: target, expression: { ...shape.expression, holdsCounts: queryCounts } };
    return INGEST_KERNEL.resolve(INGEST.options.defaults(), query).params;
  };
  // The cells' values stored (no counts), the reference's counts normalized at the total: two totals, two recipes.
  const low = resolvedAt(1e4, { queryCounts: false });
  const high = resolvedAt(1e6, { queryCounts: false });
  assert.deepEqual([low.values, low.reference_values, low.target_sum, high.target_sum], ['stored', 'log1p', 1e4, 1e6]);
  assert.notDeepEqual(low, high);
  assert.match(INGEST.code({ ...INGEST.options.defaults(), ...high }), /sc\.pp\.normalize_total\(adata_ref, target_sum=1000000\)/);
  // Both sides normalized: one total; neither: none.
  assert.equal(resolvedAt(1e6, { queryCounts: true }).target_sum, 1e6);
  const { shape } = selfRun(plantedSelf(makeStream(3)));
  const stored = { ...shape.expression, holdsCounts: false };
  assert.equal(Object.hasOwn(INGEST_KERNEL.resolve(INGEST.options.defaults(), { ...shape, expression: stored, reference: { ...shape.reference, expression: stored } }).params, 'target_sum'), false);
});

test('ingest: its diagnostics draw the confidence of every cell by label, and where the cells land over the reference', async () => {
  const of = plantedSelf(makeStream(11));
  const run = await mapped(selfRun(of), { n_neighbors: 9 });
  const params = run.entry.resolved.params;
  const result = { id: 'ingest-1', method: INGEST.id, summary: run.summary, recipe: { params, keys: run.entry.keys } };
  const reads = { made: true, read: async role => run.element[role] ?? null, method: INGEST };
  const drawn = Object.fromEntries(await Promise.all(diagnosticsOf(INGEST, params).map(async each => [each.id, await diagnosticOf(result, each, reads)])));
  assert.deepEqual(Object.keys(drawn).sort(), ['confidence', 'placement']);
  // A box of every cell's confidence by its label: the table counts each label's cells as the labels column holds them.
  const { codes, categories } = run.element['labels.0'].column;
  assert.equal(drawn.confidence.marks, 'cells');
  for (const [group, cells] of drawn.confidence.table.rows.map(row => [row[0], row[1]])) {
    const code = categories.indexOf(group);
    assert.equal(cells, codes.filter(each => each === code).length, `the cells of ${group}`);
  }
  // The two grids are shares of each side's cells: each sums to one, every cell of either side counted. A bin of the
  // cells' places may hold one cell: its marks are the cells'.
  assert.equal(drawn.placement.marks, 'cells');
  const sums = drawn.placement.table.rows.reduce((sum, row) => [sum[0] + row[2], sum[1] + row[3]], [0, 0]);
  for (const share of sums) assert.ok(Math.abs(share - 1) < 1e-9, `a grid's shares sum to ${share}`);
  assert.deepEqual(drawn.placement.picks.map(pick => pick.options.map(option => option.value)), [['query', 'reference']]);
});

/** Pancreas as the app reads it: its counts by cell in original order, its cell types and its stored UMAP. */
async function pancreas(t) {
  const reader = await datasetReader(t, 'pancreas.zarr');
  if (reader === null) return null;
  const pass = await readPass(reader, null);
  const { rows, genes, orientation } = pass.cut.integers;
  const read = passMatrixOf(pass.blocks, { orientation, rows, genes });
  // Each pass row's scope row: the cells in original order are the scope's.
  const passRowOf = new Int32Array(rows);
  for (let row = 0; row < rows; row++) passRowOf[pass.scopeRow.length === 0 ? row : pass.scopeRow[row]] = row;
  const csr = { ...read, genes };
  const types = await readCodes(reader, 'cell_type', rows);
  const umap = await readRows(reader, 'X_umap', rows, 2);
  return { rows, genes, csr, passRowOf, types, umap };
}

test('ingest: Pancreas\'s first 1,000 cells mapped onto themselves: bit-identical projections, itself first, the vote over its lists', async t => {
  const data = await pancreas(t);
  if (data === null) return;
  const first = Array.from({ length: 1000 }, (_, cell) => data.passRowOf[cell]);
  const components = PANCREAS.components;
  const loadings = new Float64Array(data.genes * components);
  const fixture = arrayOf(PANCREAS.loadings);
  PANCREAS.genes.forEach((gene, at) => loadings.set(fixture.subarray(at * components, (at + 1) * components), gene * components));
  const of = {
    matrix: rowsOf(data.csr, first), rows: Int32Array.from(PANCREAS.genes), loadings, components,
    codes: Int32Array.from({ length: 1000 }, (_, cell) => data.types.codes[cell]), categories: data.types.categories,
    embedding: data.umap.slice(0, 2000),
  };
  // A cell lands among its own neighbours: the median distance it moves from its own place is under the median
  // distance from a cell to its k-th nearest other cell on the embedding (developer doc 40, reference mapping).
  const { moved, radius } = await exactCase(of, PANCREAS.neighbors);
  t.diagnostic(`median moved ${moved}; median distance to the ${PANCREAS.neighbors}th neighbour ${radius}`);
  assert.ok(moved < radius, `the median cell moves ${moved} from its own place, its neighbours lie within ${radius}`);
});

/**
 * Pancreas split in two as the generator splits it, the kernel's run of
 * the query onto the reference handed as the plan hands it: scanpy's
 * components of the reference (the fixture's), its cell types and stored
 * UMAP; and the pieces the run was made of.
 */
async function pancreasSplit(t, params = {}) {
  const data = await pancreas(t);
  if (data === null) return null;
  const n = data.rows;
  assert.equal(n, PANCREAS.cells);
  const reference = [];
  const query = [];
  for (let cell = 0; cell < n; cell++) {
    const hashed = Number((BigInt(cell) * 2654435761n) % 2n ** 32n);
    (hashed >>> 31 === 0 ? reference : query).push(cell);
  }
  assert.equal(reference.length, PANCREAS.reference);
  const components = PANCREAS.components;
  const loadings = new Float64Array(data.genes * components);
  const fixture = arrayOf(PANCREAS.loadings);
  PANCREAS.genes.forEach((gene, at) => loadings.set(fixture.subarray(at * components, (at + 1) * components), gene * components));
  const scores = arrayOf(PANCREAS.scores);
  const ids = Array.from({ length: data.genes }, (_, gene) => `GENE${gene}`);
  const codes = data.types.codes;
  const referenceCodes = Int32Array.from(reference, cell => codes[cell]);
  const queryCodes = Int32Array.from(query, cell => codes[cell]);
  const referencePlaced = pick(data.umap, 2, reference);
  const matrixOf = cells => rowsOf(data.csr, cells.map(cell => data.passRowOf[cell]));
  const queryMatrix = matrixOf(query);
  const expression = matrix => ({ genes: data.genes, selected: data.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' });
  const of = {
    shape: {
      cells: query.length, target_sum: PANCREAS.target_sum, totals: { source: 'summed' }, expression: expression(queryMatrix), genes: { ids, names: null },
      reference: {
        cells: reference.length, target_sum: PANCREAS.target_sum, totals: { source: 'summed' }, expression: { genes: data.genes, holdsCounts: true }, genes: { ids, names: null },
        labelings: { 'labels.0': { key: 'cell_type', categories: data.types.categories.length } },
        embeddings: { embedding: { key: 'X_umap', dims: 2 } },
        decompositions: { basis: { key: 'X_pca', origin: 'stored', components, zeroCenter: true, scale: false, values: null, genes: { ids, names: null }, rows: Int32Array.from(PANCREAS.genes) } },
        curve: PANCREAS.curve,
      },
    },
    inputs: {
      matrix: { key: null, parts: { matrix: queryMatrix } },
      reference_matrix: { key: null, parts: { matrix: matrixOf(reference) } },
      basis: { key: 'X_pca', parts: { loadings } },
      'labels.0': { key: 'cell_type', parts: { codes: referenceCodes }, answers: { codes: { categories: data.types.categories } } },
      embedding: { key: 'X_umap', parts: { values: referencePlaced } },
    },
  };
  return { data, of, run: await mapped(of, { ...SCANPY, ...params }), query, reference, queryCodes, referenceCodes, referencePlaced, scores, loadings, ids, components };
}

test('ingest: Pancreas split in two, against scanpy\'s ingest: the labels and the placement at least scanpy\'s lowest of five seeds', async t => {
  const split = await pancreasSplit(t);
  if (split === null) return;
  const { of, run, query, queryCodes, referenceCodes, referencePlaced, scores, components } = split;
  assert.equal(run.summary.shared, PANCREAS.genes.length);
  const labels = run.element['labels.0'].column.codes;
  let right = 0;
  for (let cell = 0; cell < query.length; cell++) if (labels[cell] === queryCodes[cell]) right++;
  const accuracy = right / query.length;
  // The placement's measures, as the generator takes scanpy's (exact neighbours, every mapped cell).
  const k = PANCREAS.neighbors;
  const projection = run.element.projection.array.values;
  const placed = run.element.placement.array.values;
  const inSpace = nearest(scores, projection, components, k);
  const onPlace = nearest(referencePlaced, placed, 2, k);
  let kept = 0;
  let around = 0;
  for (let cell = 0; cell < query.length; cell++) {
    const near = new Set(onPlace.subarray(cell * k, (cell + 1) * k));
    for (let at = cell * k; at < (cell + 1) * k; at++) if (near.has(inSpace[at])) kept++;
    if (voteOf(onPlace, cell, k, referenceCodes) === queryCodes[cell]) around++;
  }
  const measured = { accuracy, kept: kept / (query.length * k), labels: around / query.length };
  t.diagnostic(`ours ${JSON.stringify(measured)}; scanpy's lowest ${JSON.stringify(PANCREAS.lowest)}; its vote over exact lists ${JSON.stringify(PANCREAS.exact)}; the reference's ceiling ${JSON.stringify(PANCREAS.ceiling)}`);
  // The labels: scanpy's vote over the exact neighbours of its projection, which its approximate search stands for
  // (its five seeds' searches agree with each other here, and differ from the exact lists on one cell).
  assert.ok(measured.accuracy >= PANCREAS.exact.accuracy, `accuracy: ours ${measured.accuracy} against scanpy's vote over exact lists ${PANCREAS.exact.accuracy}`);
  for (const measure of ['kept', 'labels']) {
    assert.ok(measured[measure] >= PANCREAS.lowest[measure], `${measure}: ours ${measured[measure]} against scanpy's lowest of five seeds ${PANCREAS.lowest[measure]}`);
  }
  // Centred by the reference's means, the default: halves of one dataset lie on each other either way, so its labels
  // are held to scanpy's too.
  const byReference = await mapped(of);
  const codes2 = byReference.element['labels.0'].column.codes;
  let right2 = 0;
  for (let cell = 0; cell < query.length; cell++) if (codes2[cell] === queryCodes[cell]) right2++;
  t.diagnostic(`centred by the reference's means: accuracy ${right2 / query.length}`);
  assert.ok(right2 / query.length >= PANCREAS.exact.accuracy, `accuracy: ${right2 / query.length} by the reference's means against scanpy's vote over exact lists ${PANCREAS.exact.accuracy}`);
});

/** A matrix's rows as a CSR element of a store. */
const csrElement = matrix => sparse({
  format: 'csr', indptr: Int32Array.from(matrix.byRows.indptr), indices: Int32Array.from(matrix.byRows.indices), data: Float32Array.from(matrix.byRows.values),
  shape: [matrix.rows, matrix.genes],
});

test('ingest planned and run as the page runs it, onto a reference storing scanpy\'s components: the labels, projection, confidence and placement of the kernel run on what the plan hands it', async t => {
  const split = await pancreasSplit(t);
  if (split === null) return;
  const { of, run, ids, loadings, scores, components, referenceCodes, referencePlaced, data } = split;
  const genes = Array.from(ids);
  const n = of.shape.cells;
  const r = of.shape.reference.cells;
  const text = value => array([value], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } });
  const number = value => array(Float64Array.of(value), { dtype: '<f8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } });
  const marked = new Set(PANCREAS.genes);
  const referenceTree = minimalAnnData({
    nObs: r, genes, X: csrElement(of.inputs.reference_matrix.parts.matrix),
    obs: { cell_type: categorical(Int8Array.from(referenceCodes), data.types.categories.map(String)) },
    // Beside it a latent space of no loadings that the name rule ranks first: Automatic reads the one projected onto.
    obsm: mapping({ X_umap: dense(referencePlaced, [r, 2]), X_pca: dense(scores, [r, components]), X_scVI: dense(new Float32Array(r * 10), [r, 10]) }),
    extra: {
      var: stringFrame(genes, { highly_variable: array(genes.map((_, gene) => marked.has(gene)), { dtype: '|b1' }) }),
      varm: mapping({ PCs: dense(Float32Array.from(loadings), [genes.length, components]) }),
      // The curve of the stored UMAP, as the kernel's own run is handed it.
      uns: mapping({ pca: mapping({ params: mapping({ mask_var: text('highly_variable') }) }), umap: mapping({ params: mapping({ a: number(PANCREAS.curve.a), b: number(PANCREAS.curve.b) }) }) }),
    },
  });
  const queryTree = minimalAnnData({ nObs: n, genes, X: csrElement(of.inputs.matrix.parts.matrix) });
  const references = referencesOf(t, { 'pancreas reference': { source: pickedFolder(referenceTree, 'reference.zarr') } });
  const page = await openComputePage(t, { source: pickedFolder(queryTree, 'query.zarr'), references });
  page.dispatcher.setConfirmer(() => true);
  await page.act(INGEST.action, { ...INGEST.options.defaults(), ...SCANPY, reference: 'pancreas reference', labels: ['cell_type'], embedding: 'X_umap' });
  const result = page.computed.value().results.find(each => each.method === INGEST.id);
  assert.ok(result !== undefined, 'a result landed');
  assert.equal(result.recipe.params.basis, 'PCs', 'the stored components are read');
  const { keys } = result.recipe;
  const read = async (slot, key) => specOfRead({ slot, key, modality: null, role: 'final' }, await readElement(page, result.id, slot, key));
  const bits = values => Buffer.from(values.buffer, values.byteOffset, values.byteLength);
  const labels = await read('obs', keys['labels.0']);
  assert.deepEqual(Array.from(labels.column.codes), Array.from(run.element['labels.0'].column.codes), 'the labels');
  assert.ok(bits((await read('obs', keys['confidence.0'])).column.values).equals(bits(run.element['confidence.0'].column.values)), 'the confidence');
  assert.ok(bits((await read('obsm', keys.projection)).array.values).equals(bits(run.element.projection.array.values)), 'the projection');
  assert.ok(bits((await read('obsm', keys.placement)).array.values).equals(bits(run.element.placement.array.values)), 'the placement');
  assert.equal(result.recipe.params.origin, 'stored');
});

test('ingest planned and run as the page runs it, onto scanpy\'s usual reference (its counts of every gene in raw, X and its components of the highly variable genes alone): its loadings read on var, its matrix on raw, the same mapping as scanpy\'s ingest and as the kernel\'s run on the file\'s genes', async t => {
  const split = await pancreasSplit(t);
  if (split === null) return;
  const { of, run, ids, scores, components, referenceCodes, referencePlaced, data } = split;
  const genes = Array.from(ids);
  const r = of.shape.reference.cells;
  const counts = of.inputs.reference_matrix.parts.matrix;
  // As the generator's reference holds it (`PANCREAS.raw`): raw the counts of every gene of the file.
  assert.deepEqual([PANCREAS.raw.genes, PANCREAS.raw.counts], [genes.length, true]);
  const kept = PANCREAS.genes;
  const column = new Int32Array(genes.length).fill(-1);
  kept.forEach((gene, at) => { column[gene] = at; });
  // X: the log1p of the counts at the total over every gene, of the highly variable genes alone (var).
  const ptr = [0];
  const at = [];
  const values = [];
  const { indptr, indices, values: entries } = counts.byRows;
  for (let cell = 0; cell < r; cell++) {
    let total = 0;
    for (let e = indptr[cell]; e < indptr[cell + 1]; e++) total += entries[e];
    for (let e = indptr[cell]; e < indptr[cell + 1]; e++) {
      if (column[indices[e]] < 0) continue;
      at.push(column[indices[e]]);
      values.push(Math.log1p((entries[e] * PANCREAS.target_sum) / total));
    }
    ptr.push(at.length);
  }
  const X = sparse({ format: 'csr', indptr: Int32Array.from(ptr), indices: Int32Array.from(at), data: Float32Array.from(values), shape: [r, kept.length] });
  const text = value => array([value], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } });
  const flag = value => array([value], { dtype: '|b1', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } });
  const number = value => array(Float64Array.of(value), { dtype: '<f8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } });
  const pca = Object.fromEntries(Object.entries(PANCREAS.raw.pca).map(([key, value]) => [key, typeof value === 'boolean' ? flag(value) : text(value)]));
  const varNames = kept.map(gene => genes[gene]);
  const referenceTree = minimalAnnData({
    nObs: r, genes: varNames, X,
    obs: { cell_type: categorical(Int8Array.from(referenceCodes), data.types.categories.map(String)) },
    obsm: mapping({ X_umap: dense(referencePlaced, [r, 2]), X_pca: dense(scores, [r, components]) }),
    extra: {
      var: stringFrame(varNames, { highly_variable: array(varNames.map(() => true), { dtype: '|b1' }) }),
      varm: mapping({ PCs: dense(arrayOf(PANCREAS.loadings), [kept.length, components]) }),
      raw: mapping({ X: csrElement(counts), var: stringFrame(genes) }),
      uns: mapping({ pca: mapping({ params: mapping(pca) }), umap: mapping({ params: mapping({ a: number(PANCREAS.curve.a), b: number(PANCREAS.curve.b) }) }) }),
    },
  });
  const queryTree = minimalAnnData({ nObs: of.shape.cells, genes, X: csrElement(of.inputs.matrix.parts.matrix) });
  const references = referencesOf(t, { 'pancreas reference': { source: pickedFolder(referenceTree, 'reference.zarr') } });
  const page = await openComputePage(t, { source: pickedFolder(queryTree, 'query.zarr'), references });
  page.dispatcher.setConfirmer(() => true);
  await page.act(INGEST.action, { ...INGEST.options.defaults(), ...SCANPY, reference: 'pancreas reference', labels: ['cell_type'], embedding: 'X_umap' });
  const result = page.computed.value().results.find(each => each.method === INGEST.id);
  assert.ok(result !== undefined, 'a result landed');
  assert.deepEqual([result.recipe.params.basis, result.recipe.params.origin, result.recipe.params.reference_values], ['PCs', 'stored', 'log1p']);
  assert.equal(result.recipe.inputs.find(input => input.role === 'reference_matrix').slot, 'raw', 'the reference\'s counts are read in raw');
  // The form's Reference components names what the run read: the components that hold their loadings.
  const held = await references.acquire({ reference: 'pancreas reference', type: INGEST.action }, { origin: 'form' });
  assert.deepEqual((await page.compute.referenceLatents(held, BASIS)).map(each => each.key), ['X_pca']);
  held.release();
  const read = async (slot, key) => specOfRead({ slot, key, modality: null, role: 'final' }, await readElement(page, result.id, slot, key));
  const { keys } = result.recipe;
  const planned = {
    element: {
      'labels.0': await read('obs', keys['labels.0']), 'confidence.0': await read('obs', keys['confidence.0']),
      projection: await read('obsm', keys.projection), placement: await read('obsm', keys.placement),
    },
  };
  sameMapping(planned, run, 'onto the reference as scanpy keeps it');
  // scanpy's ingest of that reference (the generator's): the labels its vote over exact lists gives, at least.
  const codes = planned.element['labels.0'].column.codes;
  let right = 0;
  for (let cell = 0; cell < codes.length; cell++) if (codes[cell] === split.queryCodes[cell]) right++;
  assert.ok(right / codes.length >= PANCREAS.exact.accuracy, `accuracy ${right / codes.length} against scanpy's ${PANCREAS.exact.accuracy}`);
});

test('ingest planned and run as the page runs it, onto a reference with latent spaces and no components (as every sample): PCA made on it first, the labels of the kernel run on the components it made; a latent named that has none refused', async t => {
  const split = await pancreasSplit(t);
  if (split === null) return;
  const { of, ids, components, referenceCodes, referencePlaced, data } = split;
  const genes = Array.from(ids);
  const r = of.shape.reference.cells;
  const referenceTree = minimalAnnData({
    nObs: r, genes, X: csrElement(of.inputs.reference_matrix.parts.matrix),
    obs: { cell_type: categorical(Int8Array.from(referenceCodes), data.types.categories.map(String)) },
    // Latent spaces of no loadings: an X_pca of its own (no varm, no record) and one the name rule ranks first.
    obsm: mapping({ X_umap: dense(referencePlaced, [r, 2]), X_pca: dense(new Float32Array(r * 20), [r, 20]), X_scVI: dense(new Float32Array(r * 10), [r, 10]) }),
  });
  const queryTree = minimalAnnData({ nObs: of.shape.cells, genes, X: csrElement(of.inputs.matrix.parts.matrix) });
  const references = referencesOf(t, { 'pancreas reference': { source: pickedFolder(referenceTree, 'reference.zarr') } });
  const page = await openComputePage(t, { source: pickedFolder(queryTree, 'query.zarr'), references });
  page.dispatcher.setConfirmer(() => true);
  await page.act(INGEST.action, { ...INGEST.options.defaults(), reference: 'pancreas reference', labels: ['cell_type'], embedding: 'X_umap' });
  const result = page.computed.value().results.find(each => each.method === INGEST.id);
  assert.ok(result !== undefined, 'a result landed');
  assert.equal(result.recipe.params.origin, 'computed');
  // The components the run made on the reference, read where it keeps them, handed to the kernel as a plan hands them.
  const { lease } = references.acquired.at(-1);
  // Neither X_scVI nor the X_pca of no loadings is one the form lists or Automatic names.
  const held = await references.acquire({ reference: 'pancreas reference', type: INGEST.action }, { origin: 'form' });
  const listed = (await page.compute.referenceLatents(held, BASIS)).map(each => each.key);
  held.release();
  assert.ok(!listed.includes('X_scVI') && !listed.includes('X_pca'), `the form lists ${listed.join(', ')}`);
  const loadingsKey = result.recipe.params.basis;
  const width = result.recipe.params.n_pcs;
  const channel = new MessageChannel();
  const shape = { type: 'f64', length: genes.length * width, row: width };
  const [loadings] = await Promise.all([
    readHandoff({ ...shape, port: channel.port2 }, null),
    lease.adapter.fillVarmRows(loadingsKey, { target: { ...shape, port: channel.port1 }, signal: new AbortController().signal }),
  ]);
  channel.port2.close();
  const direct = await mapped({
    ...of,
    shape: { ...of.shape, reference: { ...of.shape.reference, decompositions: { basis: { ...of.shape.reference.decompositions.basis, key: loadingsKey, origin: 'computed', components: width, rows: null } }, curve: null } },
    inputs: { ...of.inputs, basis: { key: 'X_pca', parts: { loadings } } },
  });
  const read = async (slot, key) => specOfRead({ slot, key, modality: null, role: 'final' }, await readElement(page, result.id, slot, key));
  assert.deepEqual(Array.from((await read('obs', result.recipe.keys['labels.0'])).column.codes), Array.from(direct.element['labels.0'].column.codes), 'the labels');
  let right = 0;
  const codes = direct.element['labels.0'].column.codes;
  for (let cell = 0; cell < codes.length; cell++) if (codes[cell] === split.queryCodes[cell]) right++;
  t.diagnostic(`on the components made on the reference: accuracy ${right / codes.length}`);
  // A latent named that holds no loadings is refused by the kernel's refusal of a basis with none.
  await assert.rejects(page.act(INGEST.action, { ...INGEST.options.defaults(), reference: 'pancreas reference', labels: ['cell_type'], reference_pcs: 'X_scVI' }),
    error => error instanceof ActionRefused && error.code === 'kernel-refused' && error.cause?.code === 'no-basis' && error.cause.facts.loadings === false);
});

/**
 * A planted query and reference as files a person picks: counts of `cells` cells over `genes` genes each, the
 * reference's cell types and (`umapStored`) its UMAP (and each of `embeddings`, its copy), (`basis`) its principal components stored
 * with their loadings, and `uns` its records; the query's last `lacks` genes are none of the reference's.
 */
function plantedFiles({ cells = 160, genes = 24, components = 4, basis = true, umapStored = true, embeddings = [], uns = null, lacks = 0 } = {}) {
  const rng = makeStream(19);
  const counts = () => {
    const ptr = [0];
    const at = [];
    const values = [];
    for (let cell = 0; cell < cells; cell++) {
      for (let gene = 0; gene < genes; gene++) {
        if (rng.unit() > (Math.floor(gene / 6) === cell % 4 ? 0.9 : 0.4)) continue;
        at.push(gene);
        values.push(1 + rng.below(9));
      }
      ptr.push(at.length);
    }
    return sparse({ format: 'csr', indptr: Int32Array.from(ptr), indices: Int32Array.from(at), data: Float32Array.from(values), shape: [cells, genes] });
  };
  const ids = Array.from({ length: genes }, (_, gene) => `GENE${gene}`);
  const umap = Float32Array.from({ length: cells * 2 }, (_, at) => 4 * ((at >> 1) % 4) * (at & 1 ? -1 : 1) + rng.unit());
  const placed = Object.fromEntries([...(umapStored ? ['X_umap'] : []), ...embeddings].map(key => [key, dense(Float32Array.from(umap), [cells, 2])]));
  const records = uns === null ? {} : { uns };
  const stored = basis ? {
    obsm: mapping({ ...placed, X_pca: dense(Float32Array.from({ length: cells * components }, () => rng.unit()), [cells, components]) }),
    extra: { varm: mapping({ PCs: dense(Float32Array.from({ length: genes * components }, () => rng.unit() - 0.5), [genes, components]) }), ...records },
  } : { obsm: mapping(placed), extra: records };
  const reference = minimalAnnData({ nObs: cells, genes: ids, X: counts(), obs: { cell_type: categorical(Int8Array.from({ length: cells }, (_, cell) => cell % 4), ['a', 'b', 'c', 'd']) }, ...stored });
  return { reference: pickedFolder(reference, 'reference.zarr'), query: pickedFolder(minimalAnnData({ nObs: cells, genes: ids.map((id, gene) => (gene < genes - lacks ? id : `OTHER${gene}`)), X: counts() }), 'query.zarr') };
}

test('ingest says how many of the reference\'s component genes both datasets hold: before a run once the reference is open, on its line where some are missing, as its answer, its step and its record say after; where the reference does not say which genes its components are of, only after; of components made on it, once they are made, also where they are kept from an earlier opening', async t => {
  const flag = value => array([value], { dtype: '|b1', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } });
  // A record of components of every gene, as scanpy writes it.
  const recorded = () => mapping({ pca: mapping({ params: mapping({ use_highly_variable: flag(false), zero_center: flag(true) }) }) });
  // `known`: when the plan knows the components' genes: always, never, or once they are made (a gene selection of 4,000).
  for (const [what, { known, of = 24, ...given }] of Object.entries({
    'nine genes missing': { known: 'before', lacks: 9, uns: recorded() },
    'none missing': { known: 'before', uns: recorded() },
    'nine missing, no record': { known: 'never', lacks: 9 },
    'three hundred missing, the components made on the reference': { known: 'once made', lacks: 300, genes: 4_300, basis: false, of: 4_000 },
  })) {
    const files = plantedFiles(given);
    const references = referencesOf(t, { 'planted reference': { source: files.reference } });
    const page = await openComputePage(t, { source: files.query, references });
    page.dispatcher.setConfirmer(() => true);
    const params = { ...INGEST.options.defaults(), reference: 'planted reference', labels: ['cell_type'], embedding: false };
    /** What a price says of the genes while a form holds the reference open, by a run not made yet. */
    const priced = async n_neighbors => {
      const form = await references.acquire(params);
      const price = await page.compute.priceRun(INGEST.action, { ...params, n_neighbors });
      form.release();
      return price;
    };
    const before = await priced(5);
    const outcome = await page.act(INGEST.action, params);
    const { basis_genes, shared, left_out } = outcome;
    assert.equal(basis_genes, of, what);
    assert.equal(shared + left_out, of, what);
    if (of === 24) assert.equal(left_out, given.lacks ?? 0, what);
    else assert.ok(left_out > 0 && left_out <= given.lacks, `${what}: ${left_out}`);
    const count = value => value.toLocaleString('en-US');
    assert.ok(INGEST.sentence(outcome.resolved, outcome).includes(`(${count(shared)} of its ${count(of)} component genes shared)`), INGEST.sentence(outcome.resolved, outcome));
    const result = page.computed.value().results.find(each => each.id === outcome.result);
    const { basis } = specOfRead({ slot: 'uns', key: result.recipe.keys.record, modality: null, role: 'final' }, await readElement(page, result.id, 'uns', result.recipe.keys.record)).value;
    assert.deepEqual([basis.genes, basis.shared, basis.left_out].map(Number), [of, shared, left_out], `${what}: the record`);
    // Another run onto the reference: while the page keeps it open, and once it is let go and opened again.
    const after = await priced(5);
    assert.equal(priceLine(await priced(params.n_neighbors)), '160 cells · computed already', `${what}: the run made`);
    references.letGo();
    const again = await priced(5);
    for (const [when, price, says] of [['before', before, known === 'before'], ['after', after, known !== 'never'], ['opened again', again, known !== 'never']]) {
      assert.deepEqual(price.geneOverlap, says ? { held: shared, of, from: null } : null, `${what}: ${when}`);
      const missing = says && left_out > 0;
      assert.equal(priceLine(price).startsWith(`${count(shared)}/${count(of)} genes · `), missing, `${what}, ${when}: ${priceLine(price)}`);
      assert.equal(price.words.includes(`${count(shared)} of the ${count(of)} genes of the reference's components held`), missing, `${what}, ${when}: ${price.words}`);
    }
  }
});

test('a reference with no embedding: a placement is refused in words of the reference, with the choice that places no cell, and a mapping of labels alone runs', async t => {
  const files = plantedFiles({ umapStored: false });
  const page = await openComputePage(t, { source: files.query, references: referencesOf(t, { 'planted reference': { source: files.reference } }) });
  page.dispatcher.setConfirmer(() => true);
  const params = { ...INGEST.options.defaults(), reference: 'planted reference', labels: ['cell_type'] };
  await assert.rejects(page.act(INGEST.action, params), error => error.code === 'compute-no-embedding'
    && /the reference has none: choose "None" for Placed on \(/.test(error.message) && !error.message.includes('this dataset'));
  await assert.rejects(page.act(INGEST.action, { ...params, embedding: 'X_umap' }), error => error.code === 'no-such-embedding-array'
    && /no obsm array "X_umap" in the reference; it has no embedding\.$/.test(error.message));
  assert.deepEqual((await page.act(INGEST.action, { ...params, embedding: false })).basis_genes, 24);
});

/** The bytes of a mapping's four elements of the cells, as the page reads them. */
async function mappedBytes(page, result) {
  const read = async (slot, key, part) => {
    const values = specOfRead({ slot, key, modality: null, role: 'final' }, await readElement(page, result.id, slot, key))[part];
    return Buffer.from(values.values.buffer, values.values.byteOffset, values.values.byteLength).toString('base64');
  };
  const { keys } = result.recipe;
  return {
    labels: Array.from(specOfRead({ slot: 'obs', key: keys['labels.0'], modality: null, role: 'final' }, await readElement(page, result.id, 'obs', keys['labels.0'])).column.codes),
    confidence: await read('obs', keys['confidence.0'], 'column'),
    projection: await read('obsm', keys.projection, 'array'),
    placement: await read('obsm', keys.placement, 'array'),
  };
}

for (const basis of [true, false]) {
  test(`ingest made again from its recipe once its values left this browser, onto a reference ${basis ? 'storing its components' : 'with no components (made there again)'}: the reference opened again for the making, the same values`, async t => {
    const files = plantedFiles({ basis });
    const references = referencesOf(t, { 'planted reference': { source: files.reference } });
    const page = await openComputePage(t, { source: files.query, references });
    page.dispatcher.setConfirmer(() => true);
    const said = [];
    const deaf = page.compute.queue.subscribe(({ run }) => { if (run.state === 'running') said.push({ phase: run.phase, step: run.step, progress: run.progress }); });
    const ran = await page.act(INGEST.action, { reference: 'planted reference', labels: ['cell_type'], embedding: 'X_umap' });
    deaf();
    // The components made on the reference are of the mapping's own price: its share moves while they are made.
    const making = said.findLastIndex(({ phase }) => phase?.endsWith('of the reference'));
    assert.equal(making >= 0, !basis, 'the reference is computed on only where it holds no components');
    if (!basis) {
      assert.equal(said[making].step, 0);
      assert.ok(said[making + 1].progress > 0, `the mapping starts at ${said[making + 1].progress} of its price`);
    }
    const result = page.computed.value().results.find(each => each.id === ran.result);
    assert.equal(result.recipe.params.origin, basis ? 'stored' : 'computed');
    const first = await mappedBytes(page, result);
    // Its bytes removed for room: listed as not made, then made again from its recipe.
    await page.compute.queue.whenIdle();
    const record = (await keptCatalog(page.disk.environment).list()).find(each => each.id === result.id);
    await page.computed.remove([]);
    await page.history.undo();
    assert.deepEqual(await removeComputedResults([`result:${record.path}`], page.disk.environment), { removed: 1, held: 0 });
    await page.history.redo();
    assert.deepEqual(page.compute.results().map(row => row.state), ['not-made']);
    const opened = references.acquired.length;
    await page.compute.make(result.id);
    assert.deepEqual(page.compute.results().map(row => row.state), ['ready']);
    assert.equal(references.acquired.length, opened + 1, 'the reference is opened for the making');
    assert.ok(references.acquired.at(-1).lease.released, 'and let go once it is made');
    assert.deepEqual(await mappedBytes(page, result), first, 'the same labels, confidence, projection and placement');
  });
}

for (const kept of [true, false]) {
  test(`ingest twice onto one reference with no components, ${kept ? 'kept open by the page between the runs (one reader)' : 'let go between the runs and opened again'}: the gene selection and PCA made on it for the first are read by the second, never made again`, async t => {
    const files = plantedFiles({ basis: false });
    const references = referencesOf(t, { 'planted reference': { source: files.reference } });
    const page = await openComputePage(t, { source: files.query, references });
    page.dispatcher.setConfirmer(() => true);
    const params = { ...INGEST.options.defaults(), reference: 'planted reference', labels: ['cell_type'], embedding: 'X_umap' };
    await page.act(INGEST.action, params);
    assert.equal(references.kept()?.title, 'planted reference', 'the page keeps the reference the run mapped onto');
    if (!kept) references.letGo();
    await page.act(INGEST.action, { ...params, ...SCANPY });
    assert.equal(references.opened, kept ? 1 : 2);
    await page.compute.queue.whenIdle();
    const made = await keptCatalog(page.disk.environment).list();
    assert.deepEqual(made.filter(each => each.method !== INGEST.id).map(each => each.method).sort(), ['highly-variable-genes', 'pca'], 'one gene selection and one PCA made on the reference');
    const bases = made.filter(each => each.method === INGEST.id).map(each => each.recipe.inputs.find(input => input.role === 'basis'));
    assert.equal(bases.length, 2);
    assert.deepEqual(bases[1], bases[0], 'both mappings read the one PCA');
    // Another dataset open: the reference kept for this one is let go.
    page.openDataset('another');
    assert.equal(references.kept(), null);
  });
}

test('ingest planned onto a reference of two UMAPs and a t-SNE whose graph records its neighbours: each placement with the curve of the record its embedding\'s key names, the default curve on the t-SNE; Automatic\'s neighbours the graph\'s, else 15', async t => {
  const number = value => array(Float64Array.of(value), { dtype: '<f8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } });
  const integer = value => array(Int32Array.of(value), { dtype: '<i4', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } });
  const curves = { umap: { a: 1.25, b: 0.75 }, umap_2: { a: 0.5, b: 1.5 } };
  const curveRecord = ({ a, b }) => mapping({ params: mapping({ a: number(a), b: number(b) }) });
  const recorded = 9;
  const uns = mapping({
    umap: curveRecord(curves.umap), umap_2: curveRecord(curves.umap_2),
    tsne: mapping({ params: mapping({ perplexity: number(30) }) }),
    neighbors: mapping({ params: mapping({ n_neighbors: integer(recorded) }) }),
  });
  const recipeOf = async (files, params) => {
    const references = referencesOf(t, { 'planted reference': { source: files.reference } });
    const page = await openComputePage(t, { source: files.query, references });
    page.dispatcher.setConfirmer(() => true);
    const ran = await page.act(INGEST.action, { ...INGEST.options.defaults(), reference: 'planted reference', labels: ['cell_type'], ...params });
    return page.computed.value().results.find(each => each.id === ran.result).recipe.params;
  };
  const files = plantedFiles({ embeddings: ['X_umap_2', 'X_tsne'], uns });
  const fallback = umapCurve(1, 0.5);
  // Left to Automatic the cells are placed on the reference's UMAP, as the form says, not on the first embedding by name.
  for (const [embedding, curve] of [[null, curves.umap], ['X_umap', curves.umap], ['X_umap_2', curves.umap_2], ['X_tsne', fallback]]) {
    const params = await recipeOf(files, { embedding });
    assert.deepEqual({ a: params.a, b: params.b }, { a: curve.a, b: curve.b }, `the curve ${embedding ?? 'Automatic'} is placed with`);
    assert.equal(params.n_neighbors, recorded, 'Automatic\'s neighbours: the graph\'s');
  }
  assert.equal((await recipeOf(files, { embedding: 'X_umap', n_neighbors: 5 })).n_neighbors, 5, 'neighbours given are taken');
  // A UMAP of umap-learn's whose curve the layout does not compute (a minimum distance of twice the spread) is refused by its name.
  const steep = plantedFiles({ uns: mapping({ umap: curveRecord({ a: 0.000435, b: 3.891 }) }) });
  await assert.rejects(recipeOf(steep, { embedding: 'X_umap' }), { code: 'kernel-refused', message: /X_umap.*choose another embedding, or none/ });
  assert.equal((await recipeOf(plantedFiles(), { embedding: 'X_umap' })).n_neighbors, INGEST_NEIGHBORS, 'a graph that records none: 15');
});

test('ingest made again from its recipe: its reference unreachable, it is not made, with the reason; another dataset under its name now, it is refused', async t => {
  const files = plantedFiles();
  let reachable = true;
  let digest = null;
  const planted = referencesOf(t, { 'planted reference': { source: files.reference } });
  const references = {
    ...planted,
    async acquire(params, options) {
      if (!reachable) throw new ActionRefused('The reference planted reference could not be opened: the network is offline.', { code: 'dataset-open-failed' });
      const lease = await planted.acquire(params, options);
      return digest === null ? lease : { ...lease, digest, release: () => lease.release() };
    },
  };
  const page = await openComputePage(t, { source: files.query, references });
  page.dispatcher.setConfirmer(() => true);
  const ran = await page.act(INGEST.action, { reference: 'planted reference', labels: ['cell_type'], embedding: 'X_umap' });
  await page.compute.queue.whenIdle();
  const record = (await keptCatalog(page.disk.environment).list()).find(each => each.id === ran.result);
  await page.computed.remove([]);
  await page.history.undo();
  await removeComputedResults([`result:${record.path}`], page.disk.environment);
  await page.history.redo();
  reachable = false;
  await assert.rejects(page.compute.make(ran.result), { code: 'dataset-open-failed' });
  assert.deepEqual(page.compute.results().map(row => row.state), ['not-made']);
  reachable = true;
  digest = 'digest-of-another-version';
  await assert.rejects(page.compute.make(ran.result), { code: 'rerun-reference-other' });
  assert.deepEqual(page.compute.results().map(row => row.state), ['not-made']);
});

test('a result made because a read asks for its values (a session opened) asks about its reference\'s link the tab has not seen before anything is requested: declined, it stays not made with the refusal; a link seen here is not asked about', async t => {
  const files = plantedFiles();
  const address = 'https://reference.example/planted.zarr';
  const link = { latencyMs: 1, bytesPerMs: 1e6, backgroundConcurrency: 4, protocol: 'h2' };
  const references = referencesOf(t, { [address]: { source: files.reference, link } });
  const seen = new Set([address]);
  const page = await openComputePage(t, { source: files.query, references, addressSeen: async each => seen.has(each) });
  const asked = [];
  let answer = () => true;
  page.dispatcher.setConfirmer(question => {
    if (question.confirm !== null) asked.push([question.meta.origin, question.confirm]);
    return answer(question);
  });
  const ran = await page.act(INGEST.action, { reference: address, labels: ['cell_type'], embedding: 'X_umap' });
  const result = page.computed.value().results.find(each => each.id === ran.result);
  const labels = result.recipe.keys['labels.0'];
  // Its values gone from this browser, as in a session opened in another tab: the state names it, not made.
  const notMade = async () => {
    await page.compute.queue.whenIdle();
    const record = (await keptCatalog(page.disk.environment).list()).find(each => each.id === result.id);
    await page.computed.remove([]);
    await page.history.undo();
    await removeComputedResults([`result:${record.path}`], page.disk.environment);
    await page.history.redo();
    assert.equal(page.compute.results().find(row => row.id === result.id).state, 'not-made');
  };
  await notMade();
  // A link this tab has not seen: a read of the values asks first, as a session's work; declined, nothing is requested.
  seen.clear();
  answer = question => question.confirm !== 'unseen-link';
  const opened = references.acquired.length;
  await assert.rejects(page.adapter.getObsFieldData(labels), error => error instanceof ActionRefused && error.code === 'action-declined');
  assert.deepEqual(asked, [['session', 'unseen-link']]);
  assert.equal(references.acquired.length, opened, 'nothing is requested of the link');
  await page.compute.queue.whenIdle();
  assert.equal(page.compute.results().find(row => row.id === result.id).state, 'not-made');
  // The question is the making's, asked under its own signal: a read that stops waiting leaves it asked for whoever
  // else waits, and the making's Stop (its row in the queue) ends it; whoever still waits hears the cancellation.
  let questioned = null;
  let onQuestion;
  const questionAsked = new Promise(resolve => { onQuestion = resolve; });
  answer = question => new Promise((_, reject) => {
    questioned = question;
    onQuestion();
    question.signal.addEventListener('abort', () => reject(question.signal.reason), { once: true });
  });
  const reading = new AbortController();
  const stoppedRead = page.adapter.getObsFieldData(labels, { signal: reading.signal }).then(() => null, error => error);
  await questionAsked;
  reading.abort(cancelled('user', 'The read was stopped.'));
  assert.ok(isCancellation(await stoppedRead), 'the read that stopped waiting hears its own stop');
  assert.equal(questioned.signal.aborted, false, 'the question stays the making\'s');
  const waiting = page.computed.make(result.id).then(() => null, error => error);
  assert.equal(page.compute.queue.cancel(), true, 'the making has its row in the queue');
  assert.equal(questioned.signal.aborted, true, 'its Stop ends the question');
  assert.ok(isCancellation(await waiting), 'whoever still waits on the making hears its stop');
  assert.equal(references.acquired.length, opened, 'nothing is requested of the link');
  await page.compute.queue.whenIdle();
  assert.equal(page.compute.results().find(row => row.id === result.id).state, 'not-made');
  // Allowed: made, and the read answered.
  answer = () => true;
  asked.length = 0;
  assert.ok((await page.adapter.getObsFieldData(labels)) !== null);
  assert.deepEqual(asked, [['session', 'unseen-link']]);
  assert.equal(page.compute.results().find(row => row.id === result.id).state, 'ready');
  // A link seen in this tab is not asked about.
  await notMade();
  seen.add(address);
  asked.length = 0;
  await page.adapter.getObsFieldData(labels);
  assert.deepEqual(asked, []);
  assert.equal(page.compute.results().find(row => row.id === result.id).state, 'ready');
});

test('a reference named by a signed link is kept as its public form: the step, its label and code line, the recipe and its answer hold no key, and only this tab reads through the link as given', async t => {
  const files = plantedFiles();
  const signed = 'https://bucket.s3.amazonaws.com/reference.zarr?X-Amz-Credential=AKIAEXAMPLE&X-Amz-Signature=deadbeef';
  const kept = 'https://bucket.s3.amazonaws.com/reference.zarr';
  const link = { latencyMs: 1, bytesPerMs: 1e6, backgroundConcurrency: 4, protocol: 'h2' };
  // The host reads the file only through the signed link; its public form names a file it refuses.
  const planted = { [signed]: { source: files.reference, link } };
  const references = referencesOf(t, planted);
  const page = await openComputePage(t, { source: files.query, references });
  const asked = [];
  page.dispatcher.setConfirmer(question => {
    if (question.confirm !== null) asked.push([question.meta.origin, question.confirm]);
    return true;
  });
  // The person's own run of a link they named is not asked about it.
  const ran = await page.act(INGEST.action, { reference: signed, labels: ['cell_type'], embedding: 'X_umap' });
  assert.deepEqual(asked, []);
  assert.equal(references.acquired.at(-1).params.reference, signed, 'the run reads through the link as given');
  const step = page.history.active.steps.get(page.history.active.headId);
  const result = page.computed.value().results.find(each => each.id === ran.result);
  const keyless = value => !/AKIAEXAMPLE|deadbeef|X-Amz/.test(JSON.stringify(value));
  for (const [what, value] of Object.entries({ params: step.params, label: step.label, code: step.code, recipe: result.recipe, asked: result.asked, answer: ran })) {
    assert.ok(keyless(value), `${what} holds no key: ${JSON.stringify(value)}`);
  }
  assert.equal(step.params.reference, kept);
  assert.equal(result.recipe.params.reference, kept);
  assert.match(step.code, /reference=".*reference\.zarr"/);

  // Its values gone: made again in this tab, read through the link as given again.
  const notMade = async () => {
    await page.compute.queue.whenIdle();
    const record = (await keptCatalog(page.disk.environment).list()).find(each => each.id === result.id);
    await page.computed.remove([]);
    await page.history.undo();
    await removeComputedResults([`result:${record.path}`], page.disk.environment);
    await page.history.redo();
  };
  await notMade();
  await page.compute.make(result.id);
  assert.equal(references.acquired.at(-1).params.reference, signed);
  assert.deepEqual(page.compute.results().map(row => row.state), ['ready']);
});

test('a recipe naming a link this tab was never given with its key (a session file written elsewhere) is read through its public form alone: a host that needs the key refuses, and the result stays not made', async t => {
  const files = plantedFiles();
  const kept = 'https://bucket.s3.amazonaws.com/elsewhere.zarr';
  const link = { latencyMs: 1, bytesPerMs: 1e6, backgroundConcurrency: 4, protocol: 'h2' };
  // First served as it is, so a run of it records the recipe; then only through a key this tab was never given.
  const planted = { [kept]: { source: files.reference, link } };
  const references = referencesOf(t, planted);
  const page = await openComputePage(t, { source: files.query, references });
  const ran = await page.act(INGEST.action, { reference: kept, labels: ['cell_type'], embedding: 'X_umap' });
  const result = page.computed.value().results.find(each => each.id === ran.result);
  assert.equal(result.recipe.params.reference, kept);
  delete planted[kept];
  planted[`${kept}?X-Amz-Credential=AKIAOTHER&X-Amz-Signature=cafe`] = { source: files.reference, link };
  await page.compute.queue.whenIdle();
  const record = (await keptCatalog(page.disk.environment).list()).find(each => each.id === result.id);
  await page.computed.remove([]);
  await page.history.undo();
  await removeComputedResults([`result:${record.path}`], page.disk.environment);
  await page.history.redo();
  await assert.rejects(page.compute.make(result.id), new RegExp(`No planted reference is named ${kept.replaceAll('.', '\\.')}`));
  assert.deepEqual(page.compute.results().map(row => row.state), ['not-made']);
});

test('an agent\'s run is asked about what it reads of a reference over a link, and not of a file its host reads by its path', async t => {
  const files = plantedFiles();
  const planted = referencesOf(t, { 'atlases/reference.h5ad': { source: files.reference, link: { latencyMs: 1, bytesPerMs: 1e6, backgroundConcurrency: 4, protocol: 'h2' } } });
  let byPath = false;
  const references = { ...planted, acquire: async (params, options) => ({ ...(await planted.acquire(params, options)), byPath }) };
  const page = await openComputePage(t, { source: files.query, references });
  const asked = [];
  page.dispatcher.setConfirmer(question => {
    if (question.confirm === 'large-download') asked.push(question.detail);
    return true;
  });
  const run = more => page.dispatcher.dispatch(INGEST.action, { reference: 'atlases/reference.h5ad', labels: ['cell_type'], embedding: 'X_umap', ...more }, { origin: 'agent', agent: 'Claude' });
  await run({});
  assert.equal(asked.length, 1);
  byPath = true;
  await run({ n_neighbors: 10, if_exists: 'keep' });
  assert.equal(asked.length, 1);
});

test('a reference opens on its run\'s place in the queue: the person\'s Stop stops the opening; a file its host serves only whole is asked about, its size known, before it downloads, unless the person named it in their own run', async t => {
  const files = plantedFiles();
  const planted = referencesOf(t, { 'planted reference': { source: files.reference } });
  const whole = { name: 'reference.h5ad', url: 'https://whole.example.org/reference.h5ad', bytes: 5e9, why: 'whole.example.org does not serve parts of files', signal: null };
  /** Each opening: its options, and whether it was fetched (`downloaded`, once its holder let it). */
  const openings = [];
  let hold = null;
  const references = {
    ...planted,
    async acquire(params, options) {
      const opening = { options, downloaded: false };
      openings.push(opening);
      if (hold !== null) {
        hold.entered();
        await new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
      }
      // A file its host serves only whole: asked about before a byte of it is fetched.
      await options.confirmWhole?.(whole);
      opening.downloaded = true;
      return { ...(await planted.acquire(params, options)), whole: true };
    },
  };
  const page = await openComputePage(t, { source: files.query, references });
  const questions = [];
  let answer = () => true;
  page.dispatcher.setConfirmer(question => {
    // What it is asked about beyond its start's estimate (the agent's every action): its whole download.
    if (question.detail !== null) questions.push(question);
    return answer(question);
  });
  const params = { reference: 'planted reference', labels: ['cell_type'], embedding: 'X_umap' };

  // The person's run, its reference opening: its row is in the queue, and Stop stops the opening.
  let entered;
  hold = { entered: () => entered() };
  const inQueue = new Promise(resolve => { entered = resolve; });
  const stopped = page.act(INGEST.action, params);
  await inQueue;
  assert.deepEqual(page.compute.queue.state().runs.map(run => run.method), [INGEST.id]);
  await page.dispatcher.dispatch('compute.cancel', {});
  await assert.rejects(stopped, isCancellation);
  assert.ok(openings[0].options.signal.aborted, 'the opening was stopped');
  assert.equal(openings[0].downloaded, false);
  await page.compute.queue.whenIdle();
  assert.deepEqual(page.compute.queue.state().runs, []);
  hold = null;

  // An agent's run: the whole download asked first, with its size, and the reads of a file here whole not again.
  const agent = { origin: 'agent', agent: 'Claude' };
  answer = question => question.detail === null;
  await assert.rejects(page.dispatcher.dispatch(INGEST.action, params, agent), error => error instanceof ActionRefused && error.code === 'action-declined');
  assert.deepEqual(questions.map(question => [question.confirm, question.detail]), [['large-download', `It ${wholeDownloadWhat(whole)}.`]]);
  assert.equal(openings.at(-1).downloaded, false, 'declined, nothing is downloaded');
  answer = () => true;
  questions.length = 0;
  const ran = (await page.dispatcher.dispatch(INGEST.action, params, agent)).outcome;
  assert.deepEqual(questions.map(question => question.detail), [`It ${wholeDownloadWhat(whole)}.`]);

  // The person's own run of a reference they named is their choice: nothing is asked.
  questions.length = 0;
  await page.act(INGEST.action, { ...params, n_neighbors: 10, if_exists: 'keep' });
  assert.deepEqual(questions, []);
  assert.equal(openings.at(-1).downloaded, true);

  // Its values gone: a making from its recipe asks about the whole download before it, an agent's and the Make
  // button's (a session's work) alike.
  await page.compute.queue.whenIdle();
  const record = (await keptCatalog(page.disk.environment).list()).find(each => each.id === ran.result);
  await page.computed.remove([]);
  await page.history.undo();
  await page.history.undo();
  await removeComputedResults([`result:${record.path}`], page.disk.environment);
  await page.history.redo();
  questions.length = 0;
  answer = question => question.detail !== `It ${wholeDownloadWhat(whole)}.`;
  const name = `obs/${page.computed.value().results.find(each => each.id === ran.result).recipe.keys['labels.0']}`;
  await assert.rejects(page.dispatcher.dispatch('compute.make', { result: name }, agent), error => error instanceof ActionRefused && error.code === 'action-declined');
  assert.deepEqual(questions.map(question => [question.meta.origin, question.confirm, question.detail]), [['agent', 'large-download', `It ${wholeDownloadWhat(whole)}.`]]);
  assert.equal(openings.at(-1).downloaded, false);
  await page.compute.queue.whenIdle();
  assert.deepEqual(page.compute.queue.state().runs, [], 'its place in the queue is given up');
  questions.length = 0;
  await assert.rejects(page.compute.make(ran.result), error => error instanceof ActionRefused && error.code === 'action-declined');
  assert.deepEqual(questions.map(question => [question.meta.origin, question.confirm]), [['session', 'large-download']]);
  assert.equal(openings.at(-1).downloaded, false);
  answer = () => true;
  await page.compute.make(ran.result);
  assert.deepEqual(page.compute.results().find(row => row.id === ran.result).state, 'ready');
});

test('a result made again from its recipe opens its reference as a run does: an agent\'s compute.make asks first about a link the person has not seen in this tab, and not about one they have', async t => {
  const split = await pancreasSplit(t);
  if (split === null) return;
  const { of, ids, scores, components, referenceCodes, referencePlaced, data, loadings } = split;
  const genes = Array.from(ids);
  const r = of.shape.reference.cells;
  const text = value => array([value], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } });
  const marked = new Set(PANCREAS.genes);
  const referenceTree = minimalAnnData({
    nObs: r, genes, X: csrElement(of.inputs.reference_matrix.parts.matrix),
    obs: { cell_type: categorical(Int8Array.from(referenceCodes), data.types.categories.map(String)) },
    obsm: mapping({ X_umap: dense(referencePlaced, [r, 2]), X_pca: dense(scores, [r, components]) }),
    extra: {
      var: stringFrame(genes, { highly_variable: array(genes.map((_, gene) => marked.has(gene)), { dtype: '|b1' }) }),
      varm: mapping({ PCs: dense(Float32Array.from(loadings), [genes.length, components]) }),
      uns: mapping({ pca: mapping({ params: mapping({ mask_var: text('highly_variable') }) }) }),
    },
  });
  const address = 'https://reference.example/pancreas.zarr';
  const link = { latencyMs: 1, bytesPerMs: 1e6, backgroundConcurrency: 4, protocol: 'h2' };
  const references = referencesOf(t, { [address]: { source: pickedFolder(referenceTree, 'reference.zarr'), link } });
  const seen = new Set();
  const queryTree = minimalAnnData({ nObs: of.shape.cells, genes, X: csrElement(of.inputs.matrix.parts.matrix) });
  const page = await openComputePage(t, { source: pickedFolder(queryTree, 'query.zarr'), references, addressSeen: async address_ => seen.has(address_) });
  const asked = [];
  page.dispatcher.setConfirmer(question => {
    if (question.confirm === 'unseen-link') asked.push(question.confirm);
    return true;
  });
  // The person's run: no question.
  await page.act(INGEST.action, { ...INGEST.options.defaults(), reference: address, labels: ['cell_type'], embedding: false });
  assert.deepEqual(asked, []);
  const result = page.computed.value().results.find(each => each.method === INGEST.id);
  const name = `obs/${result.recipe.keys['labels.0']}`;
  // Its values removed for room: listed as not made.
  const notMade = async () => {
    await page.compute.queue.whenIdle();
    const record = (await keptCatalog(page.disk.environment).list()).find(each => each.id === result.id);
    await page.computed.remove([]);
    await page.history.undo();
    assert.deepEqual(await removeComputedResults([`result:${record.path}`], page.disk.environment), { removed: 1, held: 0 });
    await page.history.redo();
    assert.equal(page.compute.results().find(row => row.result === name).state, 'not-made');
  };
  const agent = { origin: 'agent', agent: 'Claude' };
  await notMade();
  await page.dispatcher.dispatch('compute.make', { result: name }, agent);
  assert.deepEqual(asked, ['unseen-link'], 'an unseen link is asked about first');
  await notMade();
  seen.add(address);
  await page.dispatcher.dispatch('compute.make', { result: name }, agent);
  assert.deepEqual(asked, ['unseen-link'], 'a link seen in this tab is not');
});

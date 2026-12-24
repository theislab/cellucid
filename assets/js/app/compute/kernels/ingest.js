/**
 * @fileoverview The numbers of the method `ingest` (scanpy's `tl.ingest`):
 * the cells of the dataset open mapped onto a reference dataset's principal
 * components, given the labels of their nearest reference cells and placed
 * on the reference's embedding.
 *
 * Everything that decides a value a result of this method keeps is here or
 * in the programs it imports: this module and what it imports are the
 * method's code fingerprint (kind `compute:ingest`). Its words are
 * `../methods/ingest.js`.
 *
 * - **The basis** is the reference's principal components as its plan read
 *   them (`shape.reference.decompositions.basis`): the decomposition its
 *   latent space (the input `basis`) is of, whose loadings it reads
 *   (`loadings`), a row a gene of the axis they are stored on (`genes`:
 *   `varm`'s are of `var`, `raw.varm`'s of `raw`), which need not be the
 *   axis the reference's matrix is read on (scanpy keeps counts in `raw`
 *   over more genes than the `var` its components are of).
 * - **The genes** are matched by `sharedGenes`, never by position: the
 *   query's to the basis's by id or by name, whichever shares more of the
 *   basis's genes, and the reference matrix's to the basis's alike. Each
 *   side's loadings are the basis's rows in that side's gene order, a gene
 *   the basis holds no row of a row of 0 (`rows-gather`). Both sides are
 *   projected on the same genes, the basis's that both matrices hold
 *   (`genesOf`), and the plan says how many they are (`geneOverlap`).
 * - **The centring** (`center`): the reference's means, the moments of its
 *   projection, or the query's own (scanpy's). A basis of no centring
 *   centres neither side.
 * - **The values** each side is projected from: PCA's rule on each side's
 *   matrix (log1p of counts at the target, else as stored); the reference's
 *   as its record says, else inferred from its matrix (`assumed`).
 * - **The reference's coordinates**: the projection of its matrix, by the
 *   same program as the query's, its own means centring it: the stored
 *   scores are the same projection where they are of the same values, and
 *   a query that is the reference lands on it to the bit.
 * - **The chain**: the loadings gathered, the reference projected, its
 *   means and divisors gathered, the query projected
 *   (`pca-krylov`'s `project` mode), both stacked as one latent
 *   (`latent-stack`), each query row's nearest among the reference's
 *   (`set-search`, the reference its one set: compared whole, or in
 *   partitions where the cells are many), how far a sample of the query and
 *   one of the reference's own cells lie from the reference (`set-search`
 *   again, those rows alone, compared whole: `shareOutside`), umap-learn's transform weights
 *   (`query-weights`), each query cell's vote of its neighbours' labels
 *   (`label-vote`, one step a labeling carried, each over the same lists
 *   and weights), and the transform of the query onto the reference's
 *   embedding (`umap-layout` `transform`, `TRANSFORM_EPOCHS` at
 *   `TRANSFORM_ALPHA`).
 * - **`elements`**: each labeling's labels under the reference's key and
 *   their confidence, the projection as `X_pca`, the placement under the reference
 *   embedding's key, and the record `uns['ingest']`, with the density grids
 *   of the reference and of the query on the embedding.
 *
 * @module app/compute/kernels/ingest
 */

import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { shapeOf } from '../../../numerics/program.js';
import { LABEL_VOTE } from '../../../numerics/programs/label-vote.js';
import { LATENT_STACK, ROWS_GATHER } from '../../../numerics/programs/latent-columns.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { PCA_KRYLOV } from '../../../numerics/programs/pca-krylov.js';
import { QUERY_WEIGHTS } from '../../../numerics/programs/query-weights.js';
import { SET_SEARCH, searchesWhole } from '../../../numerics/programs/set-search.js';
import { TRANSFORM_ALPHA, UMAP_LAYOUT, curveComputed, umapCurve } from '../../../numerics/programs/umap-layout.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { totalsMade, totalsRecipe, totalsStep } from './cell-totals.js';
import { targetSumOf } from './facts/cell-totals.js';
import { estimatedOf, notCountsOf } from './counts.js';
import { RECALL_BAR } from '../../../numerics/facts/neighbor-search.js';
import { TRANSFORM_EPOCHS } from '../../../numerics/facts/umap-layout.js';
import { INGEST_NEIGHBORS } from './facts/ingest.js';

/**
 * The labelings of the reference a run carries, in the order carried, each
 * with the role its plan read it under (`labels.<i>`: the instances of the
 * list of labelings `labels`) and its key and categories as read.
 *
 * @param {{labelings?: Record<string, {key: string, categories: number|null}|null>}} reference
 * @returns {Array<{role: string, key: string, categories: number|null}>}
 */
function labelingsOf(reference) {
  const carried = [];
  for (let at = 0; reference.labelings?.[`labels.${at}`] !== undefined; at++) {
    const labeling = reference.labelings[`labels.${at}`];
    if (labeling === null) throw new TypeError(`Ingest carries the labelings its plan read, and labels.${at} read none.`);
    carried.push({ role: `labels.${at}`, key: labeling.key, categories: labeling.categories });
  }
  return carried;
}

/** The values a side is projected from, as PCA names them. */
const LOG1P = 'log1p';
const NORM = 'norm';
const STORED = 'stored';
const PEARSON = 'pearson_residuals';

/** The centrings a run offers: the reference's means, or the query's own (scanpy's). */
const INGEST_CENTRES = Object.freeze(['reference', 'query']);

/** The cells of a side of each grid of the record's density: its cells on the embedding's first two axes, binned. */
const DENSITY_GRID = 64;

/** umap-learn's transform: its repulsion's weight and the pushes a firing draws (`negative_sample_rate`). */
const TRANSFORM_GAMMA = 1;
const TRANSFORM_NEGATIVES = 5;

/**
 * The cells of each side whose distances to the reference say whether the query lies outside it: every one of theirs
 * is compared with the whole reference, so a run spends little on them beside its search.
 */
const OUTSIDE_SAMPLE = 300;

/** The share of the reference's own cells that lie nearer the rest of it than a cell called outside does. */
const OUTSIDE_QUANTILE = 0.99;

/** The curve of a reference embedding whose own the plan read none of: umap-learn's defaults (spread 1, min_dist 0.5). */
const DEFAULT_CURVE = Object.freeze({ spread: 1, min_dist: 0.5 });

/** A gene's id as it is matched: upper case, an Ensembl id's version suffix (`.12`) left out. */
const idKey = id => {
  const upper = String(id).toUpperCase();
  return /^ENS[A-Z]*\d+\.\d+$/.test(upper) ? upper.slice(0, upper.lastIndexOf('.')) : upper;
};

/** A gene's name as it is matched: upper case (scanpy compares names so). */
const nameKey = name => String(name).toUpperCase();

/**
 * A gene axis's keys by `key`, made once an axis (`keyed`): the key of each
 * gene (null for a gene with no name), and by key the position of the one
 * gene that holds it, −1 for a key held twice.
 * @typedef {{keys: Array<string|null>, at: Map<string, number>}} KeyedAxis
 */

/** Each axis's keys, by its array and the key: an axis's arrays are the reader's own, one for each axis. */
const keyedAxes = new WeakMap();

/** The keys of the gene axis `genes` (an axis's ids or names) by `key` (`KeyedAxis`). */
function keyed(genes, key) {
  let byKey = keyedAxes.get(genes);
  if (byKey === undefined) keyedAxes.set(genes, (byKey = new Map()));
  let axis = byKey.get(key);
  if (axis === undefined) {
    const keys = new Array(genes.length);
    const at = new Map();
    for (let gene = 0; gene < genes.length; gene++) {
      const name = genes[gene];
      if (name === null || name === undefined || name === '') {
        keys[gene] = null;
        continue;
      }
      const made = key(name);
      keys[gene] = made;
      at.set(made, at.has(made) ? -1 : gene);
    }
    axis = { keys, at };
    byKey.set(key, axis);
  }
  return axis;
}

/**
 * One matching of the two datasets' genes by their keys (`keyed`), over the
 * reference's candidate rows: the position of each query gene's row among
 * the reference's (−1 for none), how many candidates are shared, and the
 * rows of those dropped for a key held twice on either side (never the
 * first kept).
 * @param {KeyedAxis} reference
 * @param {KeyedAxis} query
 * @param {ArrayLike<number>|null} rows - null: every gene of the reference
 */
function matchBy(reference, query, rows) {
  const at = new Int32Array(query.keys.length).fill(-1);
  let shared = 0;
  /** @type {number[]} */
  const twice = [];
  const count = rows === null ? reference.keys.length : rows.length;
  for (let i = 0; i < count; i++) {
    const row = rows === null ? i : rows[i];
    const made = reference.keys[row];
    if (made === null) continue;
    const there = query.at.get(made);
    if (reference.at.get(made) === -1 || there === -1) {
      twice.push(row);
      continue;
    }
    if (there === undefined) continue;
    at[there] = row;
    shared++;
  }
  return { at, shared, twice };
}

/** A matching made, by each of its five arrays in turn (`sharedGenes`); `NONE` stands for an array not given. */
const matchings = new WeakMap();
const NONE = Object.freeze({});

/**
 * The genes two gene axes share, of the basis: `reference` the genes the
 * basis's loadings are rows of, `query` the genes of a matrix projected on
 * it (the cells', or the reference's own where it is read on another axis).
 * Matched by id (`var_names`, an Ensembl id's version left out) and by name
 * (the column of gene names, else the ids), each upper-cased; the matching
 * that shares more of the basis's genes is taken, a tie the ids'. A key
 * held by two genes of either side drops every gene under it: the axes are
 * the names as their files give them (`resolve.js` `matrixGenes`), so
 * which of the two the other dataset's gene is is not known. Each axis is
 * keyed once and each pair of axes matched once: a plan, its price and its
 * chain match the same arrays again, and each takes its own copy of `at`.
 *
 * @param {{reference: {ids: ArrayLike<string>, names: ArrayLike<string>|null}, query: {ids: ArrayLike<string>,
 *   names: ArrayLike<string>|null}, rows?: ArrayLike<number>|null}} of - `rows`: the positions of the basis's genes
 *   among `reference`'s (null: every gene of it)
 * @returns {{match: 'ids'|'names', at: Int32Array, basis: number, shared: number, twice: ReadonlyArray<number>}} `at`: by
 *   query gene, the row of the basis it takes (its position among `reference`'s genes), or −1; `twice`: the rows of the
 *   basis dropped for a key held twice
 */
export function sharedGenes({ reference, query, rows = null }) {
  let level = matchings;
  for (const part of [reference.ids, reference.names ?? NONE, query.ids, query.names ?? NONE]) {
    let next = level.get(part);
    if (next === undefined) level.set(part, (next = new WeakMap()));
    level = next;
  }
  let made = level.get(rows ?? NONE);
  if (made === undefined) {
    const ids = matchBy(keyed(reference.ids, idKey), keyed(query.ids, idKey), rows);
    const names = matchBy(keyed(reference.names ?? reference.ids, nameKey), keyed(query.names ?? query.ids, nameKey), rows);
    const byNames = names.shared > ids.shared;
    const taken = byNames ? names : ids;
    made = { match: byNames ? 'names' : 'ids', at: taken.at, basis: rows === null ? reference.ids.length : rows.length, shared: taken.shared, twice: taken.twice };
    level.set(rows ?? NONE, made);
  }
  return { ...made, at: made.at.slice() };
}

/** The genes `genes` (of a matrix projected on the basis) matched to the basis's own (`sharedGenes`). */
const onBasis = (basis, genes) => sharedGenes({ reference: basis.genes, query: genes, rows: basis.rows ?? null });

/**
 * The query's genes and those of the reference's matrix, each matched to
 * the basis's. The loadings, the query's matrix and the reference's may
 * each be on an axis of its own, so what the reference's projection says
 * of a gene (its mean, its divisor) is found by where that gene lies in
 * the reference's matrix, never by the row of its loadings.
 *
 * A gene of the basis that either matrix lacks has no part in either
 * projection. Left out of one side alone, it would move every cell of the
 * other by what the gene adds there: the query's cells, whatever they are,
 * would lie together by the reference's cells that add least, and agree on
 * their label.
 *
 * @param {Object} basis
 * @param {Object} queryGenes
 * @param {Object} referenceGenes
 * @returns {{match: 'ids'|'names', basis: number, twice: number, shared: number, asked: number, own: number,
 *   loadings: Int32Array, moments: Int32Array, ownLoadings: Int32Array}} `shared`: the basis's genes in both
 *   matrices; `asked`: in the query's; `own`: in the reference's; `twice`: those left out for a key two genes of the
 *   query, of the reference's matrix or of the basis hold; by query gene, the row of its loadings
 *   (`loadings`) and its position in the reference's matrix (`moments`), and by gene of the reference's matrix the
 *   row of its loadings (`ownLoadings`), each −1 where the gene is not in all three
 */
function genesOf(basis, queryGenes, referenceGenes) {
  const query = onBasis(basis, queryGenes);
  const own = onBasis(basis, referenceGenes);
  const placed = new Int32Array(basis.genes.ids.length).fill(-1);
  own.at.forEach((row, gene) => { if (row >= 0) placed[row] = gene; });
  const moments = query.at.map(row => (row < 0 ? -1 : placed[row]));
  const loadings = query.at.map((row, gene) => (moments[gene] < 0 ? -1 : row));
  const ownLoadings = new Int32Array(own.at.length).fill(-1);
  let shared = 0;
  moments.forEach((there, gene) => {
    if (there < 0) return;
    ownLoadings[there] = loadings[gene];
    shared++;
  });
  return { match: query.match, basis: query.basis, twice: new Set([...query.twice, ...own.twice]).size, shared, asked: query.shared, own: own.shared, loadings, moments, ownLoadings };
}

/** The values a side is projected from: counts as log1p (or as the reference's `norm`), anything else as stored. */
function queryValuesOf(holdsCounts, referenceValues) {
  if (holdsCounts !== true) return STORED;
  return referenceValues === NORM ? NORM : LOG1P;
}

/**
 * The steps of a run by what its recipe says, each at its index: what
 * `chain` lays out and `summary` and `elements` read.
 *
 * @param {Object} params - The resolved recipe
 */
function stepsOf(params) {
  const at = {};
  let next = 0;
  at.gather = next++;
  if (totalsMade(params.reference_totals)) at.referenceTotals = next++;
  at.referenceBasis = next++;
  at.referenceProject = next++;
  if (params.means === 'reference') at.means = next++;
  if (params.stds === 'reference') at.stds = next++;
  if (totalsMade(params.totals)) at.totals = next++;
  at.project = next++;
  at.stack = next++;
  at.search = next++;
  at.outside = next++;
  if (params.embedding !== false || params.weigh === 'membership') at.weights = next++;
  // One vote a labeling carried, over the same lists and weights.
  at.votes = params.labels.map(() => next++);
  if (params.embedding !== false) at.layout = next++;
  return at;
}

/** The search's parameters: the query's rows in the reference, one set. */
const searchOf = (params, references, queries) => ({ d: params.n_pcs, k: params.n_neighbors, sizes: [references], queries });

/** `count` rows evenly spaced through `rows`, the first of them `from`. */
const evenly = (rows, count, from) => Int32Array.from({ length: count }, (_, at) => from + Math.floor(((at + 0.5) * rows) / count));

/**
 * The second search: a sample of the reference's own cells, then one of the
 * query's, in the whole reference. One neighbour more than the run asks for,
 * since each of the reference's cells finds itself.
 */
function outsideSearch(params, references, queries) {
  const own = Math.min(OUTSIDE_SAMPLE, references);
  const asked = Math.min(OUTSIDE_SAMPLE, queries);
  return {
    own, asked,
    params: { d: params.n_pcs, k: Math.min(params.n_neighbors + 1, references), sizes: [references], queries: own + asked },
    order: () => {
      const order = new Int32Array(references + own + asked);
      for (let row = 0; row < references; row++) order[row] = row;
      order.set(evenly(references, own, 0), references);
      order.set(evenly(queries, asked, references), references + own);
      return order;
    },
  };
}

/**
 * The share of the query's sampled cells that lie outside the reference:
 * farther from their k-th nearest reference cell than `OUTSIDE_QUANTILE` of
 * the reference's own sampled cells lie from their k-th nearest other one.
 * 0 where nothing can be told: a reference of one cell has no other, or no
 * sampled cell of a side has a projection. It says how unlike the reference
 * the cells were measured, not whether their labels are right.
 *
 * @param {Float32Array} distances - The second search's, squared, a row of `k` a sampled cell
 * @param {{own: number, asked: number, params: {k: number}}} search - `outsideSearch`
 * @returns {number}
 */
function shareOutside(distances, { own, asked, params: { k } }) {
  if (k < 2) return 0;
  const kth = (row, rank) => distances[row * k + rank - 1];
  // A reference cell's own row is at no distance, its first: its k-th other row is the one after.
  const within = Array.from({ length: own }, (_, row) => kth(row, k)).filter(Number.isFinite).sort((a, b) => a - b);
  const across = Array.from({ length: asked }, (_, row) => kth(own + row, k - 1)).filter(Number.isFinite);
  if (within.length === 0 || across.length === 0) return 0;
  const bound = within[Math.min(within.length - 1, Math.floor(OUTSIDE_QUANTILE * within.length))];
  return across.filter(distance => distance > bound).length / across.length;
}

/** The layout's own parameters of a transform onto `references` fixed vertices. */
function layoutOf(params, seed, references) {
  return {
    mode: 'transform', fixed: references, dim: params.dims, a: params.a, b: params.b,
    alpha: TRANSFORM_ALPHA, epochs: params.n_epochs, gamma: TRANSFORM_GAMMA, negatives: TRANSFORM_NEGATIVES, seed,
  };
}

/**
 * The density of the reference's cells and of the query's on the
 * embedding's first two axes: two grids of `DENSITY_GRID` × `DENSITY_GRID`
 * counts over the extent of every finite position, the query over the
 * reference.
 *
 * @param {Float32Array} positions - The reference's rows, then the query's, `dim` a row
 * @param {number} references
 * @param {number} dim
 */
function densityGrids(positions, references, dim) {
  const rows = positions.length / dim;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let row = 0; row < rows; row++) {
    const x = positions[row * dim];
    const y = positions[row * dim + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  const reference = new Uint32Array(DENSITY_GRID * DENSITY_GRID);
  const query = new Uint32Array(DENSITY_GRID * DENSITY_GRID);
  if (x0 > x1) return { reference, query, extent: null };
  const bin = (value, low, high) => (high > low ? Math.min(DENSITY_GRID - 1, Math.floor(((value - low) / (high - low)) * DENSITY_GRID)) : 0);
  for (let row = 0; row < rows; row++) {
    const x = positions[row * dim];
    const y = positions[row * dim + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    (row < references ? reference : query)[bin(y, y0, y1) * DENSITY_GRID + bin(x, x0, x1)]++;
  }
  return { reference, query, extent: [x0, x1, y0, y1] };
}

/** The reference's side of a plan, or a refusal: a run reads a reference and a basis of it. */
function referenceOf(shape) {
  const reference = shape.reference ?? null;
  const basis = reference?.decompositions?.basis ?? null;
  if (basis === null) throw new KernelRefusal('no-basis', { loadings: false });
  return { ...reference, basis };
}

export const INGEST_KERNEL = Object.freeze({
  programs: Object.freeze([ROWS_GATHER, MATRIX_TOTALS, PCA_KRYLOV, LATENT_STACK, SET_SEARCH, QUERY_WEIGHTS, LABEL_VOTE, UMAP_LAYOUT]),

  /**
   * @param {{reference: string|null, reference_kind: string, reference_cells: number|null, reference_modality: string|null,
   *   n_pcs: number|null, n_neighbors: number|null, center: string, weigh: string, n_epochs: number|null,
   *   random_state: number}} params - The method's options
   * @param {{cells: number, target_sum: number, totals: {source: string, key?: string}, expression: {genes: number,
   *   holdsCounts: boolean|null}, genes: {ids: ArrayLike<string>, names: ArrayLike<string>|null},
   *   reference: {cells: number, target_sum?: number, totals?: {source: string, key?: string},
   *   expression: {genes: number, holdsCounts: boolean|null}|null, genes: {ids: ArrayLike<string>, names: ArrayLike<string>|null},
   *   labelings: {[instance: string]: {key: string, categories: number|null}}, embeddings: {embedding: {key: string, dims: number}|null},
   *   decompositions: {basis: {key: string, origin: 'stored'|'computed', components: number, zeroCenter: boolean, scale: boolean,
   *   values: string|null, genes: {ids: ArrayLike<string>, names: ArrayLike<string>|null}, rows: ArrayLike<number>|null,
   *   selection: {rows: ArrayLike<number>|null}|null}|null},
   *   curve?: {a: number, b: number}|null, graphNeighbors?: number|null}}} shape - The query's cells, matrix and
   *   genes; the reference's matrix and the genes of the axis it is read on, its labelings (`labels.<i>`, in the
   *   order carried) and embedding read, and
   *   what its plan read of the basis: its loadings' key and columns, its record's centring, scale and values (null:
   *   not recorded), the genes of the axis its loadings are stored on (a row a gene) and the positions there of the
   *   genes its record names (`rows`, null: none) and of those it is of as far as the plan knows them (`selection`,
   *   `resolve.js` `DecompositionFacts`); the curve of the UMAP its embedding is and the `n_neighbors` its graph
   *   records (null: none recorded)
   * @returns {{params: Object, seed: number|null, columns: {}}}
   */
  resolve(params, shape) {
    const reference = referenceOf(shape);
    const { basis } = reference;
    if (basis.values === PEARSON) throw new KernelRefusal('pearson');
    const labelings = labelingsOf(reference);
    const embedding = reference.embeddings?.embedding ?? null;
    if (labelings.length === 0 && embedding === null) throw new KernelRefusal('no-labels-no-embedding');
    // A transform places cells in two or three dimensions: the embedding's own.
    if (embedding !== null && embedding.dims !== 2 && embedding.dims !== 3) throw new KernelRefusal('embedding-dims', { key: embedding.key, dims: embedding.dims });
    if (!INGEST_CENTRES.includes(params.center)) throw new TypeError(`Ingest centres by the reference's means or the query's, not ${String(params.center)}.`);
    const n = shape.cells;
    const references = reference.cells;
    if (references < 1 || n < 1) throw new KernelRefusal('no-cells', { cells: n, references });
    const genes = genesOf(basis, shape.genes, reference.genes);
    // The reference's own matrix is projected on the basis too: read on a gene axis that holds none of its genes, it
    // has no coordinates.
    if (genes.asked > 0 && genes.own === 0) throw new KernelRefusal('no-own-genes', { basis: genes.basis });
    if (genes.shared === 0) throw new KernelRefusal('no-shared-genes', { basis: genes.basis, twice: genes.twice });

    // The reference's values: as its record says, else inferred from its matrix.
    const assumed = basis.values === null || basis.values === undefined;
    const referenceValues = assumed ? (reference.expression?.holdsCounts === true ? LOG1P : STORED) : basis.values;
    const values = queryValuesOf(shape.expression.holdsCounts, referenceValues);
    const centred = basis.zeroCenter === true;
    const scale = basis.scale === true;
    const queryCentre = !centred ? 'none' : params.center === 'query' ? 'own' : 'given';
    // Where the means and divisors the query is projected with come from: its own, or the moments of the reference's
    // projection (the reference's cells as this run reads them).
    const means = queryCentre === 'none' ? 'none' : queryCentre === 'own' ? 'query' : 'reference';
    const stds = !scale ? 'none' : queryCentre === 'own' ? 'query' : 'reference';
    if (reference.expression === null || reference.expression === undefined) throw new KernelRefusal('no-basis', { matrix: false });
    // A projection of no centring takes its divisors given, and the reference's own are of a centred one.
    if (!centred && scale) throw new KernelRefusal('no-basis', { std: false });

    const components = Math.min(params.n_pcs ?? basis.components, basis.components);
    // Left to Automatic, as many as the reference's graph was made with (scanpy's ingest reads its record so).
    const k = Math.min(params.n_neighbors ?? reference.graphNeighbors ?? INGEST_NEIGHBORS, references);
    const curve = reference.curve ?? umapCurve(DEFAULT_CURVE.spread, DEFAULT_CURVE.min_dist);
    if (embedding !== null && !curveComputed(curve)) throw new KernelRefusal('embedding-curve', { key: embedding.key });
    const said = {
      // The reference as it was named and read: two results of two references are two recipes.
      reference: params.reference,
      reference_kind: params.reference_kind,
      reference_cells: params.reference_cells,
      reference_modality: params.reference_modality,
      reference_id: reference.identity?.id ?? null,
      reference_version: reference.identity?.version ?? null,
      labels: labelings.map(labeling => labeling.key),
      embedding: embedding?.key ?? false,
      dims: embedding?.dims ?? null,
      basis: basis.key,
      origin: basis.origin,
      n_pcs: components,
      n_neighbors: k,
      center: centred ? params.center : 'none',
      weigh: params.weigh,
      n_epochs: embedding === null ? null : params.n_epochs ?? TRANSFORM_EPOCHS,
      match: genes.match,
      named_twice: genes.twice,
      values,
      reference_values: referenceValues,
      assumed,
      scale,
      means,
      stds,
      exact: searchesWhole([references], n),
      a: embedding === null ? null : curve.a,
      b: embedding === null ? null : curve.b,
    };
    // One total both sides are normalized to, which a side of proteins has none of.
    if (values !== STORED) Object.assign(said, totalsRecipe(shape), estimatedOf(shape.expression));
    if (referenceValues !== STORED) {
      const { totals: reference_totals, ...target } = totalsRecipe({ target_sum: shape.target_sum, totals: reference.totals });
      Object.assign(said, { ...target, reference_totals });
      if (estimatedOf(reference.expression).estimated) said.reference_estimated = true;
    }
    // Only the placement draws: a run without one is one result, whatever the seed.
    const resolved = { params: said, seed: embedding === null ? null : params.random_state, columns: {} };
    // The programs' own checks of their parameters and of a run of this size, before anything is read.
    shapeOf(SET_SEARCH, searchOf(said, references, n), { latent: (references + n) * components, order: 0 });
    const outside = outsideSearch(said, references, n);
    shapeOf(SET_SEARCH, outside.params, { latent: (references + n) * components, order: references + outside.params.queries });
    for (const labeling of labelings) {
      shapeOf(LABEL_VOTE, { k, classes: labeling.categories ?? 0, weigh: params.weigh }, { knnIndices: n * k, weights: params.weigh === 'membership' ? n * k : 0, codes: references });
    }
    if (embedding !== null) {
      shapeOf(UMAP_LAYOUT, layoutOf(said, resolved.seed, references), { start: references * embedding.dims, indptr: references + n + 1, indices: n * k, data: n * k });
    }
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number|null}} resolved
   * @param {Object} shape - As `resolve` reads it
   */
  chain(resolved, shape) {
    const { params, seed } = resolved;
    const reference = referenceOf(shape);
    const { basis } = reference;
    const at = stepsOf(params);
    const n = shape.cells;
    const references = reference.cells;
    const width = basis.components;
    const K = params.n_pcs;
    const k = params.n_neighbors;
    const genes = genesOf(basis, shape.genes, reference.genes);
    if (genes.match !== params.match) throw new TypeError(`Ingest's genes match by ${genes.match} now, and its recipe by ${params.match}.`);
    // The basis's rows: the genes of the axis its loadings are stored on.
    const Gr = basis.genes.ids.length;
    const steps = [];
    const given = [];
    /** @type {Record<string, Array<{step: number, parts: Record<string, string>, optional: {}}>>} */
    const takes = {};
    const take = (role, step, parts) => (takes[role] ??= []).push({ step, parts, optional: {} });

    // The loadings of the genes both sides hold, in the query's gene order: any other gene is a row of 0.
    steps.push({ program: ROWS_GATHER, params: { width, columns: K }, inputLengths: { from: Gr * width }, links: {} });
    given.push({ step: at.gather, input: 'at', values: genes.loadings });
    take('basis', at.gather, { loadings: 'from' });

    // The reference projected by the same program as the query, so a query that is the reference lands on it to the bit.
    {
      const stream = { X: { matrix: 'reference_matrix', order: 'scopeRow' } };
      if (at.referenceTotals !== undefined) steps.push({ ...totalsStep(params.reference_totals), streams: stream });
      // The loadings of the same genes in the reference matrix's order, the components read.
      steps.push({ program: ROWS_GATHER, params: { width, columns: K }, inputLengths: { from: Gr * width }, links: {} });
      given.push({ step: at.referenceBasis, input: 'at', values: genes.ownLoadings });
      take('basis', at.referenceBasis, { loadings: 'from' });
      const project = { mode: 'project', values: params.reference_values, k: K, center: params.center === 'none' ? 'none' : 'own', scale: params.scale };
      if (params.reference_values !== STORED) Object.assign(project, { targetSum: targetSumOf({ ...params, totals: params.reference_totals }), estimated: params.reference_estimated === true });
      const links = { basis: { step: at.referenceBasis, output: 'rows' } };
      const inputLengths = { givenMeans: 0, givenStds: 0 };
      if (at.referenceTotals !== undefined) links.totals = { step: at.referenceTotals, output: 'total' };
      else inputLengths.totals = params.reference_values === STORED ? 0 : references;
      steps.push({ program: PCA_KRYLOV, params: project, inputLengths, links, streams: stream });
      if (at.referenceTotals === undefined && params.reference_values !== STORED) take('reference_matrix', at.referenceProject, { totals: 'totals' });
    }
    // The reference's means and divisors (its projection's moments) in the query's gene order.
    for (const [name, output] of [['means', 'means'], ['stds', 'stds']]) {
      if (at[name] === undefined) continue;
      steps.push({ program: ROWS_GATHER, params: { width: 1 }, inputLengths: {}, links: { from: { step: at.referenceProject, output } } });
      given.push({ step: at[name], input: 'at', values: genes.moments });
    }

    const stream = { X: { matrix: 'matrix', order: 'scopeRow' } };
    if (at.totals !== undefined) steps.push(totalsStep(params.totals));
    const centre = params.center === 'none' ? 'none' : params.center === 'query' ? 'own' : 'given';
    const project = { mode: 'project', values: params.values, k: K, center: centre, scale: params.scale };
    if (params.values !== STORED) Object.assign(project, { targetSum: targetSumOf(params), estimated: params.estimated === true });
    const links = { basis: { step: at.gather, output: 'rows' } };
    const inputLengths = {};
    if (at.totals !== undefined) links.totals = { step: at.totals, output: 'total' };
    else inputLengths.totals = params.values === STORED ? 0 : n;
    if (at.means !== undefined) links.givenMeans = { step: at.means, output: 'rows' };
    else inputLengths.givenMeans = 0;
    if (at.stds !== undefined) links.givenStds = { step: at.stds, output: 'rows' };
    else inputLengths.givenStds = 0;
    steps.push({ program: PCA_KRYLOV, params: project, inputLengths, links, streams: stream });
    if (at.totals === undefined && params.values !== STORED) take('matrix', at.project, { totals: 'totals' });

    // The reference's rows, then the query's, as one latent.
    steps.push({
      program: LATENT_STACK, params: { width: K, columns: K }, inputLengths: {},
      links: { first: { step: at.referenceProject, output: 'scores' }, second: { step: at.project, output: 'scores' } },
    });
    steps.push({ program: SET_SEARCH, params: searchOf(params, references, n), inputLengths: { order: 0 }, links: { latent: { step: at.stack, output: 'latent' } } });
    const outside = outsideSearch(params, references, n);
    steps.push({ program: SET_SEARCH, params: outside.params, inputLengths: {}, links: { latent: { step: at.stack, output: 'latent' } } });
    given.push({ step: at.outside, input: 'order', values: outside.order() });
    const lists = { step: at.search, output: 'knnIndices' };
    if (at.weights !== undefined) {
      steps.push({ program: QUERY_WEIGHTS, params: { k, references }, inputLengths: {}, links: { knnIndices: lists, knnDistances: { step: at.search, output: 'knnDistances' } } });
    }
    // Each labeling voted over the same lists and weights: one search and one weighing for every labeling carried.
    const weighed = params.weigh === 'membership';
    labelingsOf(reference).forEach((labeling, i) => {
      steps.push({
        program: LABEL_VOTE, params: { k, classes: labeling.categories ?? 0, weigh: params.weigh },
        inputLengths: { codes: references, ...(weighed ? {} : { weights: 0 }) },
        links: { knnIndices: lists, ...(weighed ? { weights: { step: at.weights, output: 'weights' } } : {}) },
      });
      take(labeling.role, at.votes[i], { codes: 'codes' });
    });
    if (at.layout !== undefined) {
      const graph = output => ({ step: at.weights, output });
      steps.push({
        program: UMAP_LAYOUT, params: layoutOf(params, seed, references), inputLengths: { start: references * params.dims },
        links: { indptr: graph('indptr'), indices: graph('indices'), data: graph('data') },
      });
      take('embedding', at.layout, { values: 'start' });
    }
    return {
      steps,
      given,
      takes,
      gives: { projection: { step: at.project, parts: { values: 'scores' } } },
      reads: {
        outside: { step: at.outside, output: 'knnDistances' },
        ...Object.fromEntries(at.votes.flatMap((step, i) => [[`code_${i}`, { step, output: 'code' }], [`confidence_${i}`, { step, output: 'confidence' }]])),
        ...(at.layout === undefined ? {} : { positions: { step: at.layout, output: 'positions' } }),
      },
    };
  },

  /**
   * How many of the genes of the reference's components both matrices hold: the genes the cells are compared on. Null
   * where the plan does not know which genes the components are of.
   *
   * @param {Object} shape - As `resolve` reads it
   * @returns {{held: number, of: number}|null}
   */
  geneOverlap(shape) {
    const { basis, genes } = referenceOf(shape);
    if (basis.selection === null) return null;
    const { loadings } = genesOf(basis, shape.genes, genes);
    const { rows } = basis.selection;
    const marked = rows === null ? null : new Set(rows);
    return { held: loadings.filter(row => row >= 0 && (marked === null || marked.has(row))).length, of: rows === null ? basis.genes.ids.length : rows.length };
  },

  /**
   * The columns of the projection and of the placement, before they are made.
   *
   * @param {{params: {n_pcs: number, dims: number|null}}} resolved
   * @returns {{projection: number, placement?: number}}
   */
  widths(resolved) {
    return { projection: resolved.params.n_pcs, ...(resolved.params.dims === null ? {} : { placement: resolved.params.dims }) };
  },

  /**
   * @param {{resolved: {params: Object, seed: number|null}, shape: Object, keys: Record<string, string>,
   *   arrays: Record<string, Record<string, any>>, read: Record<string, any>, filled: Record<string, Record<string, any>>,
   *   summaries: Array<Record<string, number>>}} made
   */
  elements({ resolved, shape, keys, arrays, read, filled, summaries }) {
    const { params } = resolved;
    const at = stepsOf(params);
    const reference = referenceOf(shape);
    const n = shape.cells;
    const references = reference.cells;
    // Given numbers the projection could not use (a loading, mean or divisor that is not finite) end it before its scores.
    for (const step of [at.referenceProject, at.project]) {
      if (step !== undefined && summaries[step].givenUnusable > 0) throw new KernelRefusal('no-basis', { unusable: summaries[step].givenUnusable });
    }
    const out = { projection: { array: { values: arrays.projection.values, shape: [n, params.n_pcs] } } };
    params.labels.forEach((_, i) => {
      const categories = filled[`labels.${i}`].codes.categories.map(String);
      out[`labels.${i}`] = { column: { kind: 'categorical', codes: Int32Array.from(read[`code_${i}`]), categories, ordered: false } };
      out[`confidence.${i}`] = { column: { kind: 'numbers', values: Float32Array.from(read[`confidence_${i}`]) } };
    });
    let density = null;
    if (params.embedding !== false) {
      const positions = /** @type {Float32Array} */ (read.positions);
      out.placement = { array: { values: Float32Array.from(positions.subarray(references * params.dims)), shape: [n, params.dims] } };
      density = densityGrids(positions, references, params.dims);
    }
    const gathered = summaries[at.gather];
    const search = summaries[at.search];
    const record = {
      params: { n_neighbors: params.n_neighbors, n_pcs: params.n_pcs, center: params.center, weigh: params.weigh, n_epochs: params.n_epochs, match: params.match },
      reference: { ...(reference.identity ?? {}), cells: references },
      basis: {
        origin: params.origin, key: params.basis, components: params.n_pcs, genes: gathered.fromHeld, shared: gathered.held,
        left_out: gathered.fromHeld - gathered.held, named_twice: params.named_twice, means: params.means,
        transform: { values: params.values, reference_values: params.reference_values, target_sum: params.target_sum ?? null, scale: params.scale, assumed: params.assumed },
      },
      search: { exact: params.exact, k: params.n_neighbors, recall_mean: search.recallMean, recall_p01: search.recallP1 },
      share_outside: shareOutside(read.outside, outsideSearch(params, references, n)),
    };
    // Each labeling carried: the key it is written under, and the reference's key it carries.
    if (params.labels.length > 0) record.labels = Object.fromEntries(params.labels.map((key, i) => [keys[`labels.${i}`], key]));
    if (params.embedding !== false) {
      record.embedding = { reference: params.embedding, key: keys.placement, a: params.a, b: params.b, epochs: params.n_epochs };
      // Each grid a matrix of rows of the second axis's bins, as `uns` keeps an array of two dimensions.
      const grid = values => ({ $array: values, shape: [DENSITY_GRID, DENSITY_GRID] });
      record.density = { reference: grid(density.reference), query: grid(density.query), extent: density.extent === null ? null : Float64Array.from(density.extent) };
    }
    out.record = { value: record };
    return out;
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>, read: Record<string, any>}} made
   */
  summary({ resolved, summaries, read }) {
    const { params } = resolved;
    const at = stepsOf(params);
    const gathered = summaries[at.gather];
    const search = summaries[at.search];
    const answer = {
      cells: summaries[at.project].cells,
      references: summaries[at.referenceProject].cells,
      components: params.n_pcs,
      basis_genes: gathered.fromHeld,
      shared: gathered.held,
      left_out: gathered.fromHeld - gathered.held,
      named_twice: params.named_twice,
      assumed: params.assumed,
      exact: params.exact,
      k: params.n_neighbors,
      recall_mean: search.recallMean,
      recall_p01: search.recallP1,
      recall_under_bar: search.recallMean < RECALL_BAR.mean || search.recallP1 < RECALL_BAR.firstPercentile,
      unplaced: search.nonFinite,
      share_outside: shareOutside(read.outside, outsideSearch(params, summaries[at.referenceProject].cells, summaries[at.project].cells)),
    };
    // One number a labeling carried, in its order. A labeling no cell was given a label of has no confidence to
    // average: its mean and share are 0 beside its 0 cells labelled.
    if (at.votes.length > 0) {
      const each = { voted: [], unlabelled: [], votes_tied: [], confidence_mean: [], share_under_half: [] };
      at.votes.forEach((step, i) => {
        const vote = summaries[step];
        let sum = 0;
        let under = 0;
        let voted = 0;
        for (const value of read[`confidence_${i}`]) {
          if (!(value === value)) continue;
          voted++;
          sum += value;
          if (value < 0.5) under++;
        }
        each.voted.push(vote.voted);
        each.unlabelled.push(vote.unvoted);
        each.votes_tied.push(vote.tied);
        each.confidence_mean.push(voted === 0 ? 0 : sum / voted);
        each.share_under_half.push(voted === 0 ? 0 : under / voted);
      });
      Object.assign(answer, each);
    }
    if (at.layout !== undefined) {
      const layout = summaries[at.layout];
      Object.assign(answer, { epochs: layout.epochs, placed: layout.placed, placement_non_finite: layout.nonFinite });
    }
    return answer;
  },

  /**
   * The values a projection read that it cannot compute from (`counts.js`), of the query's matrix, then of the
   * reference's, or null.
   *
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  ended({ resolved, summaries, filled }) {
    const { params } = resolved;
    const at = stepsOf(params);
    return notCountsOf(summaries[at.project], filled.matrix?.matrix, params.values !== STORED, params.estimated)
      ?? (at.referenceProject === undefined ? null : notCountsOf(summaries[at.referenceProject], filled.reference_matrix?.matrix, params.reference_values !== STORED, params.reference_estimated));
  },

  examples: Object.freeze([
    {
      name: 'a stored basis and stored scores, the query centred by its own means, labels and a placement in two dimensions',
      params: { center: 'query', n_neighbors: 6 },
      run: rng => exampleRun(rng, { references: 160, queries: 70, genes: 40, components: 5, classes: 4 }),
    },
    {
      name: 'the reference\'s means, a vote weighed by membership, labels alone, some genes named apart',
      params: { weigh: 'membership', n_neighbors: 5, n_pcs: 4 },
      run: rng => exampleRun(rng, { references: 140, queries: 60, genes: 36, components: 6, classes: 3, embedding: 0, renamed: 5 }),
    },
    {
      name: 'the query is the reference, a placement in three dimensions',
      params: { n_neighbors: 7, random_state: 2 },
      run: rng => exampleRun(rng, { references: 150, queries: 0, genes: 30, components: 4, classes: 3, embedding: 3 }),
    },
    {
      name: 'two labelings carried by one search, each voted on its own, weighed by membership, and no placement',
      params: { labels: ['cell_type', 'cell_type_coarse'], weigh: 'membership', embedding: false, n_neighbors: 6 },
      run: rng => exampleRun(rng, { references: 150, queries: 64, genes: 34, components: 5, classes: 5, embedding: 0, coarse: 2 }),
    },
  ]),
});

/**
 * An example's shape and inputs: a reference of `references` cells in
 * `classes` groups of counts over `genes` genes, its basis a random one of
 * `components` loadings over every other gene; a query of `queries` cells drawn
 * alike over the same genes, its ids of another version and its names in
 * lower case, `renamed` of them under ids of another species (so matched by
 * name, upper-cased, where more genes share a name than an id); with `queries` 0,
 * the query is the reference. `embedding`: the reference embedding's
 * columns (0: none). `coarse`: the categories of a second labeling carried,
 * a coarse level of the first (0: one labeling).
 */
function exampleRun(rng, { references, queries, genes, components, classes, embedding = 2, renamed = 0, coarse = 0 }) {
  const same = queries === 0;
  const reference = exampleCounts(rng, { rows: references, genes, density: 0.35 });
  const query = same ? reference : exampleCounts(rng, { rows: queries, genes, density: 0.35 });
  const n = same ? references : queries;
  const rows = Int32Array.from({ length: genes }, (_, gene) => gene).filter(gene => gene % 2 === 0);
  const loadings = new Float64Array(genes * components);
  for (const gene of rows) for (let j = 0; j < components; j++) loadings[gene * components + j] = rng.unit() - 0.5;
  const ids = Array.from({ length: genes }, (_, gene) => `ENSG${String(gene).padStart(11, '0')}`);
  const names = Array.from({ length: genes }, (_, gene) => `Gene${gene}`);
  const codes = Int32Array.from({ length: references }, (_, row) => (row % 17 === 3 ? -1 : row % classes));
  const categories = Array.from({ length: classes }, (_, code) => `type ${code}`);
  // The coarse level: each category's group, a cell of no category of none.
  const coarseCodes = Int32Array.from(codes, code => (code < 0 ? -1 : code % Math.max(1, coarse)));
  const coarseCategories = Array.from({ length: coarse }, (_, code) => `group ${code}`);
  const shape = {
    cells: n, target_sum: 1e4, totals: { source: 'summed' },
    expression: { genes, selected: genes, entries: query.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    genes: { ids: ids.map((id, gene) => (gene < renamed ? id.replace('ENSG', 'ENSMUSG') : `${id}.2`)), names: names.map(name => name.toLowerCase()) },
    reference: {
      cells: references, target_sum: 1e4, totals: { source: 'summed' },
      expression: { genes, holdsCounts: true },
      genes: { ids, names },
      labelings: {
        'labels.0': { key: 'cell_type', categories: classes },
        ...(coarse === 0 ? {} : { 'labels.1': { key: 'cell_type_coarse', categories: coarse } }),
      },
      embeddings: { embedding: embedding === 0 ? null : { key: 'X_umap', dims: embedding } },
      decompositions: { basis: { key: 'PCs', origin: 'stored', components, zeroCenter: true, scale: false, values: null, genes: { ids, names }, rows, selection: { rows } } },
      identity: { title: 'example reference', id: 'example', version: null, modality: null },
    },
  };
  return {
    shape,
    inputs: {
      matrix: { key: null, parts: { matrix: query } },
      reference_matrix: { key: null, parts: { matrix: reference } },
      basis: { key: 'X_pca', parts: { loadings } },
      'labels.0': { key: 'cell_type', parts: { codes }, answers: { codes: { categories } } },
      ...(coarse === 0 ? {} : { 'labels.1': { key: 'cell_type_coarse', parts: { codes: coarseCodes }, answers: { codes: { categories: coarseCategories } } } }),
      ...(embedding === 0 ? {} : { embedding: { key: 'X_umap', parts: { values: exampleLatent(rng, references, embedding) } } }),
    },
  };
}

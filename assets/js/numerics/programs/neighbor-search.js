/**
 * @fileoverview The approximate neighbour search: for every cell of a latent
 * space, its k nearest other cells by Euclidean distance.
 *
 * The method, in the order it runs:
 *
 * 1. **Locality order.** The cells are put in the leaf order of one
 *    random-projection tree (Dasgupta & Freund 2008) and the latent is
 *    permuted to it in place, so cells that are near in space are near in
 *    memory for everything after. The result is mapped back at the end.
 * 2. **A forest for the first lists.** More trees of the same kind, a batch
 *    at a time; each cell is compared with the cells that share one of its
 *    leaves (the forest start of PyNNDescent, McInnes, BSD-2-Clause; no code
 *    of it is used).
 * 3. **Rounds on a frozen snapshot** (NN-descent, Dong, Charikar & Li 2011):
 *    a cell's nearest `join` neighbours and its `join` nearest reverse
 *    neighbours bring their own (their nearest `join` and their reverse
 *    neighbours); a new neighbour brings all of those, an old one only its
 *    new ones. The `join` nearest stand for the sample of a list Dong et al.
 *    join, taken by distance rather than drawn. A round reads one snapshot of
 *    the lists and writes the other, so its rows are independent of each
 *    other and of who computes them. Rounds end when one changes fewer than
 *    `delta` of the entries, or after `rounds`.
 * 4. **Its own recall.** A sample of cells is searched exactly
 *    (`neighbor-exact.js`'s kernel) and compared with the lists: the summary
 *    says how many of the true neighbours were found, and how much farther
 *    the found ones are than the true ones.
 *
 * The search keeps `kappa` nearest a cell while it runs and returns the first
 * `k` of them: wider lists find the true neighbours where k alone does not
 * (the rule that sets `kappa`, `join` and `trees` is `neighborSearchParams`).
 *
 * **Queries** (`queries`, the latent's last rows): the same program searches
 * them against the rows before them, the reference, instead. Steps 1 to 3 run
 * over the reference alone, as they would on a latent of its rows (so its
 * lists are those bytes), and the order tree keeps its splits. Then each
 * query row follows the splits to the leaf it lies in, and the queries are
 * put in the order of their leaves (a counting sort, rows in their own order
 * within a leaf). Each query on its own walks the reference's lists best
 * first from its leaf's cells, keeping `kappaQuery` nearest while the
 * frontier is within `(1 + epsilon)` times the farthest kept (pynndescent's
 * query, McInnes, BSD-2-Clause; no code of it is used); walked in leaf order,
 * queries walked one after another read the same reference rows and lists.
 * The rows are put back in the queries' own order, the first `kQuery` of
 * each, as reference cells: no byte depends on the order they were walked
 * in, which is the speed's alone. Its recall is
 * measured on a sample of the query rows against the exact search over the
 * reference (`querySearchParams` is the rule; `neighborProgramFor` says when
 * the exact search of the queries is the cheaper program).
 *
 * Everything that costs time is a kernel of `scripts/wasm-numerics/neighbors.c`. The
 * result depends on the latent and the parameters alone: ties go to the
 * smaller original position, every random choice is a draw by position, and
 * a unit of work is a range of rows or a tree, never a worker's share.
 *
 * A row with a value that is not finite is no cell of the search: it has no
 * neighbours and is no one's neighbour, and the summary counts such rows.
 *
 * @module numerics/programs/neighbor-search
 */

import { formatCountOf } from '../../utils/format-units.js';
import { AGAIN, defineProgram } from '../program.js';
import { below, draw, key3 } from '../rng.js';
import { EXACT_BLOCK, EXACT_CALL_DISTANCES, FINITE_PHASE, NEIGHBOR_EXACT, exampleLatent, exampleQueries, nonePointer, rowUnitOf, unitRowEnd, unitRowFirst } from './neighbor-exact.js';

/** Trees built and merged into the lists at a time: what the forest holds in memory, whatever the tree count. */
const TREE_BATCH = 16;
/**
 * Levels of a tree split one node a kernel call; the subtrees under them (2^levels) are built
 * a call each. The order tree's subtrees are units of their own.
 */
const TREE_TOP_LEVELS = 6;
const ORDER_SUBTREES = 2 ** TREE_TOP_LEVELS;
/** Rows of the lists (or query rows walked) one kernel call of a unit makes (milliseconds of work): a checkpoint follows each call. */
const CALL_ROWS = 2 ** 7;
/** Query rows one kernel call finds the leaves of (a descent of the order tree each, milliseconds of work). */
const LEAF_CALL_ROWS = 2 ** 10;
/** List entries one kernel call of a reverse pass scans, about: a checkpoint follows each call. */
const REVERSE_CALL_ENTRIES = 2 ** 23;
/** Ranges of rows a reverse pass is cut into: each scans every list for the rows of its range. */
const REVERSE_RANGES = 16;
/** Cells of the recall sample, at any size. */
export const RECALL_SAMPLE = 2000;
/** Sampled cells of one unit of the recall phase. */
const SAMPLE_UNIT = 40;
/** The most workers of a run on handed-over buffers. */
const HANDED_WORKERS_MOST = 6;
/** Rounds a run is priced at before it has run: what the measured latents took, give or take one. */
const ROUNDS_EXPECTED = 5;

/**
 * The recall the rule's parameters are held to, against the exact search:
 * the mean and the 1st percentile over the sampled cells.
 */
export const RECALL_BAR = Object.freeze({ mean: 0.95, firstPercentile: 0.8 });

/**
 * Under this many cells the exact search is the cheaper program: where the
 * two cost the same in the engine that runs them slowest. One number for
 * every browser engine, worker count and transport, because which program
 * runs changes the result.
 */
export const EXACT_BELOW_CELLS = 5600;

/**
 * Under this many query rows the exact search of the queries against a
 * reference is the cheaper program, at any size of the reference: the walk
 * costs the reference's own search (in proportion to its cells) and a little a
 * query, the exact search every pair, so the two cost the same at about one
 * count of queries. It is where they cross in the engine that runs them
 * slowest, rounded down (developer doc 40, reference mapping). One number for every engine, for
 * the reason `EXACT_BELOW_CELLS` is.
 */
export const EXACT_BELOW_QUERIES = 33500;

/**
 * The program that searches a latent of `cells` rows, or, with `queries`,
 * that many query rows against a reference of `cells` rows.
 *
 * @param {number} cells
 * @param {number} [queries]
 * @returns {Readonly<import('../program.js').Program>}
 */
export function neighborProgramFor(cells, queries = 0) {
  if (queries > 0) return queries < EXACT_BELOW_QUERIES ? NEIGHBOR_EXACT : NEIGHBOR_SEARCH;
  return cells < EXACT_BELOW_CELLS ? NEIGHBOR_EXACT : NEIGHBOR_SEARCH;
}

/**
 * The parameters of the approximate search for a latent, but its seed: the
 * rule a recipe records the outcome of. It is measured at 24 and at 50
 * dimensions; between them every number follows a straight line, and outside
 * them it keeps the nearer one's.
 *
 * - `kappa`, the columns searched: recall follows it, not `k`, and more
 *   dimensions need more of it. The rule's own, its floor: to 2^20 cells, 20
 *   at 24 dimensions and 30 at 50; above that, 2 more at 50 dimensions (none
 *   at 24) each time the cells double. Never under `k`.
 * - `join`, the columns of a list a round joins, and the reverse neighbours
 *   a cell keeps for it: the geometric mean of `kappa` and the floor, so
 *   every column while `k` is at most the floor, and fewer than `kappa` as
 *   `k` passes it. The candidates a round compares a cell with grow as the
 *   square of `join`, so as `kappa` grows they grow in proportion to it, as
 *   the cell's list does, where joining every column would grow them as its
 *   square for a recall far over the bar (developer doc 40, the neighbor search).
 * - `trees`: to 2^20 cells, 16 at 24 dimensions and 24 at 50. Above that the
 *   count doubles as the cells do: once for every three doublings of the
 *   cells at 24 dimensions, once for every one at 50.
 *
 * More cells need more work a cell for the same recall, much more where the
 * dimensions are many. No number falls as the cells grow, so a part of a
 * dataset never costs more than the whole.
 *
 * @param {{cells: number, dimensions: number, k: number}} latent - `k`: the
 *   other cells returned a cell
 * @returns {{d: number, k: number, kappa: number, join: number, trees: number, leafSize: number, rounds: number, delta: number}}
 */
export function neighborSearchParams({ cells, dimensions, k }) {
  const share = Math.min(1, Math.max(0, (dimensions - 24) / (50 - 24)));
  let cellDoublings = 0;
  for (let size = 2 ** 20; size < cells; size *= 2) cellDoublings++;
  const floor = Math.round(20 + 10 * share + 2 * share * cellDoublings);
  const kappa = Math.max(k, floor);
  const join = Math.round(Math.sqrt(floor * kappa));
  const trees = Math.round(16 + 8 * share) * 2 ** Math.ceil(cellDoublings / (3 - 2 * share));
  return { d: dimensions, k, kappa, join, trees, leafSize: 30, rounds: 12, delta: 0.001 };
}

/**
 * The columns of the reference's lists a walk follows, at the fewest: under
 * them a query's walk misses its neighbours however broad it is (developer
 * doc 40, reference mapping).
 */
const QUERY_GRAPH_FLOOR = 29;

/** The nearest reference cells a walk keeps, at the fewest. */
const QUERY_BREADTH_FLOOR = 24;

/**
 * The parameters of a search of `queries` query rows against a reference of
 * `cells` rows, but its seed, measured at 50 dimensions (a reference's
 * principal components):
 *
 * - the reference's own lists, by the search's rule (`neighborSearchParams`)
 *   at `2k − 1` columns, and never fewer than 29: the lists the walk follows;
 * - `kappaQuery`, the nearest cells a walk keeps: `k`, and never fewer than
 *   24, the fewest that keep the 1st percentile of recall over the bar with a
 *   step to spare at 15 neighbours (developer doc 40, reference mapping);
 * - `epsilon` 0.1: a walk expands a cell within 1.1 times the farthest kept
 *   distance (pynndescent's default).
 *
 * @param {{cells: number, queries: number, dimensions: number, k: number}} search - `cells`: the reference's rows;
 *   `k`: the reference cells a query's row holds
 */
export function querySearchParams({ cells, queries, dimensions, k }) {
  return {
    ...neighborSearchParams({ cells, dimensions, k: Math.max(2 * k - 1, QUERY_GRAPH_FLOOR) }),
    queries,
    kQuery: k,
    kappaQuery: Math.max(k, QUERY_BREADTH_FLOOR),
    epsilon: 0.1,
  };
}

/** What the random draws of a run belong to: the first number under the seed. */
const DRAWS = Object.freeze({ orderTree: 0, forest: 1, sample: 2, querySample: 3 });

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'neighbor-search': ${words}`);
}

/**
 * The first query row (or position of the leaf order) of query unit `u`, counted from the first query.
 * @param {{queryUnit: number}} S @param {number} u
 */
const queryRowFirst = (S, u) => u * S.queryUnit;

/** Past the last query row (or position) of query unit `u` (`queryRowFirst`). @param {{queries: number, queryUnit: number}} S @param {number} u */
const queryRowEnd = (S, u) => Math.min(S.queries, (u + 1) * S.queryUnit);

/** The order tree's splits, recorded where a search has queries to follow them; else the null pointer. */
const orderSplitsOf = c => (c.S.queries > 0 ? c.at.splits : nonePointer(c.at.latent));

/**
 * Tell `into` the splits a unit of the order tree's subtrees records: those
 * inside its range of the order, and its subtree's place in the split above
 * it (`neighbors.c` `record_split`: subtree u is a child under the plane when
 * u is even, over it when odd), where the subtree splits at all.
 */
function writeSubtreeSplits(into, S, cuts, u) {
  const lo = cuts[u];
  const hi = cuts[u + 1];
  if (S.queries === 0 || hi - lo <= S.leafSize) return;
  const side = u & 1;
  into.write('splits', 4 * (lo + 1), 4 * hi);
  const parent = 4 * (side === 1 ? lo : hi) + 2 + side;
  into.write('splits', parent, parent + 1);
}

/** The first reverse range `u` holds. @param {{n: number}} S @param {number} u */
const reverseFirst = (S, u) => Math.floor((u * S.n) / REVERSE_RANGES);

/**
 * Tell `into` that a unit writes row unit `u`'s rows of the lists of snapshot
 * `s` (0 or 1): their entries, distances and flags, `kappa` a row (or of
 * the forest's batch, `perm` and `leafOf`, a column `u` of each row: `batch`).
 */
function writeSnapshot(into, S, s, u) {
  const from = unitRowFirst(S, u) * S.kappa;
  const to = unitRowEnd(S, u) * S.kappa;
  into.write(s === 0 ? 'indices0' : 'indices1', from, to);
  into.write(s === 0 ? 'distances0' : 'distances1', from, to);
  into.write(s === 0 ? 'flags0' : 'flags1', from, to);
}

/** Where a node of a tree's top levels lies in `top` (its first cell, past its last, its key): the root at 0, node i's children at 2i + 1 and 2i + 2. */
const TOP_NODES = 2 ** (TREE_TOP_LEVELS + 1) - 1;

/** The first node of the top levels' last, whose subtrees `tree_build` makes: `ORDER_SUBTREES` of them from here. */
const TOP_LEAVES = ORDER_SUBTREES - 1;

/**
 * Level `level` of a tree's top levels over tree `tree` of `perm` split,
 * node by node in the order of their cells, into the level under it, in the
 * scratch `top` (`TOP_NODES`): a node small enough to be a leaf is whole in
 * its first child. Whoever builds the subtrees (`tree_build`) gets the tree
 * one call would have built: a node draws under its own key, whatever the
 * order the nodes are split in. With `splits` (a pointer, else the null one)
 * each split is recorded where a query can follow it (`neighbors.c`
 * `record_split`): node i is its parent's child under the plane when i is
 * odd, over it when even, and the root is over the plane.
 */
function splitLevel(c, perm, tree, level, splits) {
  const { n, d, leafSize } = c.S;
  const { top } = c.v;
  for (let node = 2 ** level - 1; node < 2 ** (level + 1) - 1; node++) {
    const lo = top[3 * node];
    const hi = top[3 * node + 1];
    const key = top[3 * node + 2];
    const side = node === 0 ? 1 : (node - 1) & 1;
    const mid = hi - lo > leafSize ? lo + c.x.tree_split(c.at.latent, d, perm, tree, n, lo, hi, key, c.at.vector, splits, side) : hi;
    const left = 3 * (2 * node + 1);
    top[left] = lo;
    top[left + 1] = mid;
    top[left + 2] = c.x.tree_child_key(key, 0);
    top[left + 3] = mid;
    top[left + 4] = hi;
    top[left + 5] = c.x.tree_child_key(key, 1);
  }
}

/**
 * What a call of the recall phase answers, from its units' partials (two
 * numbers a sampled cell: its recall and its distance ratio, each -1 where
 * the cell has none): the mean and the 1st percentile of the recalls, how
 * many cells were sampled, and the mean and the largest of the distance
 * ratios.
 *
 * The recalls are taken in ascending order, as a sorted copy holds them,
 * without one (a merge has no scratch, and an array made here would be
 * garbage on every member): each distinct value in turn, with the cells that
 * hold it, its share of the mean added once a cell. A recall is the share of
 * a cell's `k` true neighbours its row holds, so there are at most `k + 1`
 * values to walk.
 */
function mergeSample(parts, units, out) {
  let recalls = 0;
  let ratios = 0;
  let ratioSum = 0;
  let ratioMost = 1;
  for (let at = 0; at < parts.length; at += 2) {
    if (parts[at] >= 0) recalls++;
    const ratio = parts[at + 1];
    if (ratio >= 0) {
      ratios++;
      ratioSum += ratio;
      ratioMost = Math.max(ratioMost, ratio);
    }
  }
  const rank = Math.floor(recalls / 100);
  let recallSum = 0;
  let percentile = 1;
  let below = -Infinity;
  for (let seen = 0; seen < recalls;) {
    let value = Infinity;
    for (let at = 0; at < parts.length; at += 2) if (parts[at] >= 0 && parts[at] > below && parts[at] < value) value = parts[at];
    let cells = 0;
    for (let at = 0; at < parts.length; at += 2) if (parts[at] === value) cells++;
    if (seen <= rank && rank < seen + cells) percentile = value;
    for (let cell = 0; cell < cells; cell++) recallSum += value;
    seen += cells;
    below = value;
  }
  out[0] = recalls > 0 ? recallSum / recalls : 1;
  out[1] = percentile;
  out[2] = recalls;
  out[3] = ratios > 0 ? ratioSum / ratios : 1;
  out[4] = ratioMost;
}

export const NEIGHBOR_SEARCH = defineProgram({
  id: 'neighbor-search',
  wasm: true,

  shape(params, lengths) {
    const { d, k, kappa, join, trees, leafSize, rounds, seed } = params;
    for (const [name, value, least] of /** @type {const} */ ([['d', d, 1], ['k', k, 1], ['kappa', kappa, 1], ['join', join, 1], ['trees', trees, 1], ['leafSize', leafSize, 2], ['rounds', rounds, 0], ['seed', seed, 0]])) {
      if (!Number.isSafeInteger(value) || value < least) refuse(`${name} is ${String(value)}, not a whole number of ${least} or more.`);
    }
    if (kappa < k) refuse(`kappa (${kappa}) is the columns searched and cannot be under k (${k}), the columns returned.`);
    if (join > kappa) refuse(`join (${join}) is the columns of a list a round joins and cannot be over kappa (${kappa}), the columns searched.`);
    if (!(params.delta >= 0)) refuse(`delta is ${String(params.delta)}, not a share of 0 or more.`);
    if (lengths.latent % d !== 0) refuse(`the latent holds ${formatCountOf(lengths.latent, 'value')}, which is no whole number of rows of ${d}.`);
    const { queries = 0, kQuery = 0, kappaQuery = 0 } = params;
    if (!Number.isSafeInteger(queries) || queries < 0 || queries > lengths.latent / d) {
      refuse(`queries is ${String(queries)}, not a whole number of the latent's rows (${lengths.latent / d}).`);
    }
    if (queries > 0) {
      for (const [name, value] of /** @type {const} */ ([['kQuery', kQuery], ['kappaQuery', kappaQuery]])) {
        if (!Number.isSafeInteger(value) || value < 1) refuse(`${name} is ${String(value)}, not a whole number of 1 or more.`);
      }
      if (kappaQuery < kQuery) refuse(`kappaQuery (${kappaQuery}) is the columns a query keeps and cannot be under kQuery (${kQuery}), the columns returned.`);
      if (!(params.epsilon >= 0 && params.epsilon < Infinity)) refuse(`epsilon is ${String(params.epsilon)}, not a finite share of 0 or more.`);
    } else {
      for (const name of ['kQuery', 'kappaQuery', 'epsilon']) {
        if (params[name] !== undefined) refuse(`${name} is a part of a search with queries, and queries is 0.`);
      }
    }
    // The rows searched among (in a search with queries, the reference: the rows before them).
    const n = lengths.latent / d - queries;
    const rowUnit = rowUnitOf(n);
    const batch = Math.min(trees, TREE_BATCH);
    // The most cells a row can meet: itself, its own entries, and the leaf-mates of a batch or
    // what its joined neighbours and reverse neighbours bring. The set is a power of two over twice that.
    const meets = 1 + kappa + Math.max(batch * leafSize, 4 * join * join);
    let setSlots = 64;
    while (setSlots < 2 * meets) setSlots *= 2;
    const sample = Math.min(RECALL_SAMPLE, n);
    const queryUnit = rowUnitOf(queries);
    const querySample = Math.min(RECALL_SAMPLE, queries);
    return {
      n, d, k, kappa, join, trees, batch, leafSize, rounds, seed,
      queries, kq: kQuery, kappaQ: kappaQuery,
      queryUnit,
      queryUnits: Math.ceil(queries / queryUnit),
      querySample,
      querySampleUnits: Math.ceil(querySample / SAMPLE_UNIT),
      rowUnit,
      rowUnits: Math.ceil(n / rowUnit),
      reverseRows: Math.ceil(n / REVERSE_RANGES),
      setSlots,
      sample,
      sampleUnits: Math.ceil(sample / SAMPLE_UNIT),
      // Columns of the forest's two arrays: a batch of trees, and the second snapshot that later lies over them.
      width: Math.max(batch, kappa),
    };
  },

  buffers: S => ({
    latent: { type: 'f32', length: (S.n + S.queries) * S.d, role: 'input', row: S.d, consumed: true },
    // Position p of the locality order holds cell pi[p]; the finite rows come first.
    pi: { type: 'i32', length: S.n, role: 'state' },
    perm: { type: 'i32', length: S.n * S.width, role: 'state' },
    leafOf: { type: 'i32', length: S.n * S.width, role: 'state' },
    indices0: { type: 'i32', length: S.n * S.kappa, role: 'state' },
    distances0: { type: 'f32', length: S.n * S.kappa, role: 'state' },
    flags0: { type: 'u8', length: S.n * S.kappa, role: 'state' },
    // Dead before the first lists are written.
    finite: { type: 'u8', length: S.n, role: 'state', over: 'flags0' },
    // The forest is dead once the first lists exist: the second snapshot lies where it was.
    indices1: { type: 'i32', length: S.n * S.kappa, role: 'state', over: 'perm' },
    distances1: { type: 'f32', length: S.n * S.kappa, role: 'state', over: 'leafOf' },
    flags1: { type: 'u8', length: S.n * S.kappa, role: 'state' },
    // A round's reverse neighbours, `join` a cell.
    reverseIndices: { type: 'i32', length: S.n * S.join, role: 'state' },
    reverseFlags: { type: 'u8', length: S.n * S.join, role: 'state' },
    // With queries: the order tree's splits (`neighbors.c` `record_split`, four a position) and where each
    // reference cell lies in the order, which the queries follow; and the queries' rows, as reference cells.
    splits: { type: 'i32', length: S.queries > 0 ? 4 * S.n : 0, role: 'state' },
    inverse: { type: 'i32', length: S.queries > 0 ? S.n : 0, role: 'state' },
    // The leaf each query lies in (its first position and past its last, -1 for a query in none), the queries in
    // the order of their leaves, and the position of each in that order.
    queryLeaves: { type: 'i32', length: 2 * S.queries, role: 'state' },
    queryOrder: { type: 'i32', length: S.queries, role: 'state' },
    queryRank: { type: 'i32', length: S.queries, role: 'state' },
    // The queries' rows as they are walked, in the leaf order.
    walkIndices: { type: 'i32', length: S.queries * S.kq, role: 'state' },
    walkDistances: { type: 'f32', length: S.queries * S.kq, role: 'state' },
    // The last lists end in the first snapshot (`settle`), so the result is written over the second, where the forest
    // was. A search with queries puts the walked rows back in the queries' order there too where they fit (the
    // forest and the second snapshot are dead before the first query is walked), else in a place of their own.
    ...(S.queries > 0
      ? (S.queries * S.kq <= S.n * S.width
        ? {
          knnIndices: { type: 'i32', length: S.queries * S.kq, role: 'output', row: S.kq, over: 'perm' },
          knnDistances: { type: 'f32', length: S.queries * S.kq, role: 'output', row: S.kq, over: 'leafOf' },
        }
        : {
          knnIndices: { type: 'i32', length: S.queries * S.kq, role: 'output', row: S.kq },
          knnDistances: { type: 'f32', length: S.queries * S.kq, role: 'output', row: S.kq },
        })
      : {
        knnIndices: { type: 'i32', length: S.n * S.k, role: 'output', row: S.k, over: 'perm' },
        knnDistances: { type: 'f32', length: S.n * S.k, role: 'output', row: S.k, over: 'leafOf' },
      }),
    set: { type: 'i32', length: 2 * S.setSlots, role: 'scratch' },
    rowD: { type: 'f32', length: Math.max(S.kappa, S.kappaQ), role: 'scratch' },
    rowI: { type: 'i32', length: Math.max(S.kappa, S.kappaQ), role: 'scratch' },
    rowF: { type: 'u8', length: S.kappa, role: 'scratch' },
    // A walk's marks of the reference positions it has met, and its frontier: each position enters it once at most.
    stamp: { type: 'i32', length: S.queries > 0 ? S.n : 0, role: 'scratch' },
    heapD: { type: 'f32', length: S.queries > 0 ? S.n : 0, role: 'scratch' },
    heapI: { type: 'i32', length: S.queries > 0 ? S.n : 0, role: 'scratch' },
    general: { type: 'i32', length: 2 * S.join, role: 'scratch' },
    generalF: { type: 'u8', length: 2 * S.join, role: 'scratch' },
    vector: { type: 'f32', length: S.d, role: 'scratch' },
    stack: { type: 'i32', length: 128, role: 'scratch' },
    // A tree's top levels as they are split (`splitLevel`).
    top: { type: 'f64', length: 3 * TOP_NODES, role: 'scratch' },
    reverseCount: { type: 'i32', length: S.reverseRows, role: 'scratch' },
    reverseD: { type: 'f32', length: S.reverseRows * S.join, role: 'scratch' },
    result: { type: 'f64', length: 2, role: 'scratch' },
    sampleRows: { type: 'i32', length: SAMPLE_UNIT, role: 'scratch' },
    sampleLimit: { type: 'f32', length: SAMPLE_UNIT, role: 'scratch' },
    exactI: { type: 'i32', length: SAMPLE_UNIT * Math.max(S.k, S.kq), role: 'scratch' },
    exactD: { type: 'f32', length: SAMPLE_UNIT * Math.max(S.k, S.kq), role: 'scratch' },
    exactCount: { type: 'i32', length: SAMPLE_UNIT, role: 'scratch' },
    head: { type: 'f32', length: EXACT_BLOCK, role: 'scratch' },
  }),

  phases: {
    finite: FINITE_PHASE,

    // The locality order's start (the finite rows, then the others) and the order tree's top
    // levels. Answers where each of the subtrees under them starts, and the end of the last.
    orderTop: {
      units: () => 1,
      scratch: ['top', 'vector'],
      sends: (S, b) => b.pi + b.splits,
      writes: (S, a, u, P, into) => {
        into.write('pi', 0, S.n);
        if (S.queries > 0) into.write('splits', 0, 4 * S.n);
      },
      partial: ORDER_SUBTREES + 1,
      // A level of the tree a step.
      run(c, u, a) {
        const m = a[0];
        const { n, seed } = c.S;
        const { pi, finite, top } = c.v;
        if (c.step === 0) {
          let at = 0;
          for (let i = 0; i < n; i++) if (finite[i] === 1) pi[at++] = i;
          for (let i = 0; i < n; i++) if (finite[i] === 0) pi[at++] = i;
          top[0] = 0;
          top[1] = m;
          top[2] = key3(seed, DRAWS.orderTree, 0);
        }
        splitLevel(c, c.at.pi, 0, c.step, orderSplitsOf(c));
        if (c.step < TREE_TOP_LEVELS - 1) return AGAIN;
        for (let subtree = 0; subtree < ORDER_SUBTREES; subtree++) c.part[subtree] = top[3 * (TOP_LEAVES + subtree)];
        c.part[ORDER_SUBTREES] = m;
        return undefined;
      },
    },

    // One subtree of the order tree: its range of the order, as the call's arguments name it.
    orderSub: {
      units: () => ORDER_SUBTREES,
      scratch: ['stack', 'vector'],
      sends: (S, b) => b.pi + b.splits,
      weight: (S, cuts, u) => cuts[u + 1] - cuts[u],
      writes: (S, cuts, u, P, into) => {
        into.write('pi', cuts[u], cuts[u + 1]);
        writeSubtreeSplits(into, S, cuts, u);
      },
      run(c, u, cuts) {
        const { n, d, leafSize, seed } = c.S;
        // The subtree's key, by its path from the root: a node's key does not depend on who splits it.
        let key = key3(seed, DRAWS.orderTree, 0);
        for (let level = TREE_TOP_LEVELS - 1; level >= 0; level--) key = c.x.tree_child_key(key, (u >> level) & 1);
        c.x.tree_build(c.at.latent, d, c.at.pi, nonePointer(c.at.latent), 0, n, cuts[u], cuts[u + 1], key, leafSize, c.at.vector, c.at.stack, orderSplitsOf(c), u & 1);
      },
    },

    // The reference's rows into the order (a search's queries stay where they are), and, where there are
    // queries, where each cell now lies.
    permute: {
      units: () => 1,
      scratch: ['vector'],
      sends: (S, b) => Float32Array.BYTES_PER_ELEMENT * S.n * S.d + b.pi + b.inverse,
      writes: (S, a, u, P, into) => {
        into.write('latent', 0, S.n * S.d);
        into.write('pi', 0, S.n);
        if (S.queries > 0) into.write('inverse', 0, S.n);
      },
      run(c) {
        const { n, d, queries } = c.S;
        c.x.permute_rows(c.at.latent, n, d, c.at.pi, c.at.vector);
        if (queries === 0) return;
        const { pi, inverse } = c.v;
        for (let p = 0; p < n; p++) inverse[pi[p]] = p;
      },
    },

    // A batch of the forest: unit u builds tree `first + u` over the m cells, in the batch's place u.
    trees: {
      units: S => S.batch,
      scratch: ['stack', 'top', 'vector'],
      sends: (S, b) => Math.min(b.perm + b.leafOf, 2 * Int32Array.BYTES_PER_ELEMENT * S.n * S.batch),
      writes: (S, a, u, P, into) => {
        into.write('perm', u * S.n, (u + 1) * S.n);
        into.write('leafOf', u * S.n, (u + 1) * S.n);
      },
      // A level of the tree's top a step, then a subtree under them a step.
      run(c, u, a) {
        const first = a[0];
        const count = a[1];
        const m = a[2];
        if (u >= count) return undefined;
        const { n, d, leafSize, seed } = c.S;
        const { top } = c.v;
        const { step } = c;
        if (step === 0) {
          c.x.tree_identity(c.at.perm, u, n, m);
          top[0] = 0;
          top[1] = m;
          top[2] = key3(seed, DRAWS.forest, first + u);
        }
        const none = nonePointer(c.at.latent);
        if (step < TREE_TOP_LEVELS) {
          splitLevel(c, c.at.perm, u, step, none);
          return AGAIN;
        }
        const node = TOP_LEAVES + step - TREE_TOP_LEVELS;
        c.x.tree_build(c.at.latent, d, c.at.perm, c.at.leafOf, u, n, top[3 * node], top[3 * node + 1], top[3 * node + 2], leafSize, c.at.vector, c.at.stack, none, 0);
        return node < TOP_NODES - 1 ? AGAIN : undefined;
      },
    },

    // The batch's leaves into the first snapshot. Answers the distances evaluated.
    init: {
      units: S => S.rowUnits,
      scratch: ['rowD', 'rowF', 'rowI', 'set'],
      sends: (S, b) => b.indices0 + b.distances0 + b.flags0,
      writes: (S, a, u, P, into) => writeSnapshot(into, S, 0, u),
      partial: 1,
      // `CALL_ROWS` rows a step.
      run(c, u, a) {
        const first = a[0];
        const count = a[1];
        const m = a[2];
        const { n, d, kappa, setSlots } = c.S;
        const to = Math.min(m, unitRowEnd(c.S, u));
        const row = Math.min(m, unitRowFirst(c.S, u)) + c.step * CALL_ROWS;
        if (row >= to) return undefined;
        c.part[0] += c.x.init_range(
          c.at.latent, d, kappa, c.at.pi, c.at.perm, c.at.leafOf, n, m, count, first > 0 ? 1 : 0, row, Math.min(to, row + CALL_ROWS),
          c.at.indices0, c.at.distances0, c.at.flags0, c.at.set, setSlots, c.at.rowD, c.at.rowI, c.at.rowF
        );
        return row + CALL_ROWS < to ? AGAIN : undefined;
      },
    },

    // The reverse lists of a round, from the snapshot the round reads.
    reverse: {
      units: () => REVERSE_RANGES,
      scratch: ['reverseCount', 'reverseD'],
      sends: (S, b) => b.reverseIndices + b.reverseFlags,
      writes: (S, a, u, P, into) => {
        into.write('reverseIndices', reverseFirst(S, u) * S.join, reverseFirst(S, u + 1) * S.join);
        into.write('reverseFlags', reverseFirst(S, u) * S.join, reverseFirst(S, u + 1) * S.join);
      },
      // A stretch of the lists a step, and the range's end after the last.
      run(c, u, a) {
        const round = a[0];
        const m = a[1];
        const { kappa } = c.S;
        const from = Math.min(reverseFirst(c.S, u), m);
        const to = Math.min(reverseFirst(c.S, u + 1), m);
        if (to === from) return undefined;
        const read = (round & 1) === 0;
        if (c.step === 0) c.v.reverseCount.fill(0, 0, to - from);
        const stretch = Math.ceil(REVERSE_CALL_ENTRIES / kappa);
        const s0 = c.step * stretch;
        c.x.reverse_scan(
          kappa, c.S.join, c.at.pi, read ? c.at.indices0 : c.at.indices1, read ? c.at.distances0 : c.at.distances1, read ? c.at.flags0 : c.at.flags1, s0, Math.min(m, s0 + stretch),
          from, to, c.at.reverseIndices, c.at.reverseFlags, c.at.reverseCount, c.at.reverseD
        );
        if (s0 + stretch < m) return AGAIN;
        c.x.reverse_end(c.S.join, from, to, c.at.reverseIndices, c.at.reverseFlags, c.at.reverseCount);
        return undefined;
      },
    },

    // A round: reads snapshot `round & 1`, writes the other. Answers the new entries and the distances evaluated.
    join: {
      units: S => S.rowUnits,
      scratch: ['general', 'generalF', 'result', 'rowD', 'rowF', 'rowI', 'set'],
      sends: (S, b) => Math.max(b.indices0 + b.distances0 + b.flags0, b.indices1 + b.distances1 + b.flags1),
      writes: (S, a, u, P, into) => writeSnapshot(into, S, 1 - (a[0] & 1), u),
      partial: 2,
      // `CALL_ROWS` rows a step.
      run(c, u, a) {
        const round = a[0];
        const m = a[1];
        const { d, kappa, setSlots } = c.S;
        const { at } = c;
        const to = Math.min(m, unitRowEnd(c.S, u));
        const row = Math.min(m, unitRowFirst(c.S, u)) + c.step * CALL_ROWS;
        if (row >= to) return undefined;
        // Snapshot `round & 1` is read, the other written.
        const even = (round & 1) === 0;
        c.x.join_range(
          at.latent, d, kappa, c.S.join, at.pi, even ? at.indices0 : at.indices1, even ? at.distances0 : at.distances1, even ? at.flags0 : at.flags1,
          at.reverseIndices, at.reverseFlags, row, Math.min(to, row + CALL_ROWS), even ? at.indices1 : at.indices0, even ? at.distances1 : at.distances0,
          even ? at.flags1 : at.flags0, at.set, setSlots, at.rowD, at.rowI, at.rowF, at.general, at.generalF, at.result
        );
        c.part[0] += c.v.result[0];
        c.part[1] += c.v.result[1];
        return row + CALL_ROWS < to ? AGAIN : undefined;
      },
    },

    // The lists of an odd number of rounds, from the second snapshot into the first.
    settle: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.indices0 + b.distances0,
      writes: (S, a, u, P, into) => {
        into.write('indices0', unitRowFirst(S, u) * S.kappa, unitRowEnd(S, u) * S.kappa);
        into.write('distances0', unitRowFirst(S, u) * S.kappa, unitRowEnd(S, u) * S.kappa);
      },
      run(c, u, a) {
        const m = a[0];
        const { kappa } = c.S;
        const { indices0, distances0, indices1, distances1 } = c.v;
        const to = Math.min(m, unitRowEnd(c.S, u)) * kappa;
        // Entry by entry: a view of the rows would be made a run.
        for (let e = Math.min(m, unitRowFirst(c.S, u)) * kappa; e < to; e++) {
          indices0[e] = indices1[e];
          distances0[e] = distances1[e];
        }
      },
    },

    // The exact neighbours of the sample's cells against the lists. For each cell: its recall
    // (the share of its true neighbours its row holds) and its distance ratio (the sum of its
    // row's distances over the sum of its true neighbours': 1 when the row is as near as the
    // truth, whichever cells it holds).
    recall: {
      units: S => S.sampleUnits,
      scratch: ['exactCount', 'exactD', 'exactI', 'head', 'sampleLimit', 'sampleRows'],
      sends: () => 0,
      writes: () => {},
      partial: 2 * SAMPLE_UNIT,
      merged: 5,
      merge: mergeSample,
      // A stretch of the cells searched a step, and the sample's numbers after the last.
      run(c, u, a) {
        const m = a[0];
        const { d, k, kappa, seed } = c.S;
        const { sampleRows, sampleLimit, exactI, exactD, exactCount, indices0, distances0 } = c.v;
        if (c.step === 0) c.part.fill(-1);
        const sampled = Math.min(c.S.sample, m);
        const first = u * SAMPLE_UNIT;
        const queries = Math.min(sampled, first + SAMPLE_UNIT) - first;
        // A cell alone has no neighbour to recall.
        if (queries <= 0 || m < 2) return undefined;
        const wanted = Math.min(k, m - 1);
        if (c.step === 0) {
          const key = key3(seed, DRAWS.sample, 0);
          for (let t = 0; t < queries; t++) {
            // One cell of each of `sampled` equal stretches of the order.
            const lo = Math.floor(((first + t) * m) / sampled);
            const hi = Math.floor(((first + t + 1) * m) / sampled);
            const row = lo + below(draw(key, first + t), hi - lo);
            sampleRows[t] = row;
            // The search's own k-th distance bounds the exact one: only rows within it are looked at.
            const last = row * kappa + k - 1;
            sampleLimit[t] = indices0[last] >= 0 ? distances0[last] : Infinity;
            exactCount[t] = 0;
          }
        }
        const stretch = Math.max(EXACT_BLOCK, Math.ceil(EXACT_CALL_DISTANCES / queries / EXACT_BLOCK) * EXACT_BLOCK);
        const from = c.step * stretch;
        c.x.exact_rows(
          c.at.latent, d, k, c.at.pi, nonePointer(c.at.latent), c.at.sampleRows, 0, queries, from, Math.min(m, from + stretch),
          c.at.sampleLimit, c.at.exactI, c.at.exactD, 0, c.at.exactCount, c.at.head
        );
        if (from + stretch < m) return AGAIN;
        for (let t = 0; t < queries; t++) {
          const row = sampleRows[t] * kappa;
          let hits = 0;
          let found = 0;
          let exact = 0;
          for (let e = 0; e < exactCount[t]; e++) {
            // A true neighbour the row holds among its first k.
            for (let h = row; h < row + k; h++) {
              if (indices0[h] === exactI[t * k + e]) {
                hits++;
                break;
              }
            }
            // Distances are compared over the entries both rows hold.
            if (indices0[row + e] < 0) continue;
            found += Math.sqrt(distances0[row + e]);
            exact += Math.sqrt(exactD[t * k + e]);
          }
          c.part[2 * t] = hits / wanted;
          // Cells whose true neighbours are all copies of them have no ratio.
          c.part[2 * t + 1] = exact > 0 ? found / exact : -1;
        }
        return undefined;
      },
    },

    // The leaf of the order tree each query row of a unit lies in (`neighbors.c` `query_leaves`). Answers the finite
    // query rows.
    queryLeaves: {
      units: S => S.queryUnits,
      scratch: ['vector'],
      sends: (S, b) => b.queryLeaves,
      weight: (S, a, u) => queryRowEnd(S, u) - queryRowFirst(S, u),
      writes: (S, a, u, P, into) => into.write('queryLeaves', 2 * queryRowFirst(S, u), 2 * queryRowEnd(S, u)),
      partial: 1,
      // `LEAF_CALL_ROWS` query rows a step.
      run(c, u, a) {
        const m = a[0];
        const { n, d, leafSize } = c.S;
        const to = queryRowEnd(c.S, u);
        const row = queryRowFirst(c.S, u) + c.step * LEAF_CALL_ROWS;
        if (row >= to) return undefined;
        const { at } = c;
        c.part[0] += c.x.query_leaves(at.latent, d, m, leafSize, at.inverse, at.splits, n + row, n + Math.min(to, row + LEAF_CALL_ROWS), n, at.queryLeaves, at.vector);
        return row + LEAF_CALL_ROWS < to ? AGAIN : undefined;
      },
    },

    // The queries in the order of their leaves, by a counting sort over the leaves' first positions: the queries in
    // no leaf first, and within a leaf the queries in their own order; and each query's position in it.
    queryOrder: {
      units: () => 1,
      scratch: ['heapI'],
      sends: (S, b) => b.queryOrder + b.queryRank,
      writes: (S, a, u, P, into) => {
        into.write('queryOrder', 0, S.queries);
        into.write('queryRank', 0, S.queries);
      },
      run(c, u, a) {
        const m = a[0];
        const { queries } = c.S;
        const { queryLeaves, queryOrder, queryRank, heapI } = c.v;
        // heapI[p] counts the queries whose leaf starts at reference position p, then is where the first of them goes.
        heapI.fill(0, 0, m);
        let outside = 0;
        for (let q = 0; q < queries; q++) {
          const lo = queryLeaves[2 * q];
          if (lo < 0) outside++;
          else heapI[lo]++;
        }
        for (let p = 0, at = outside; p < m; p++) {
          const count = heapI[p];
          heapI[p] = at;
          at += count;
        }
        for (let q = 0, none = 0; q < queries; q++) {
          const lo = queryLeaves[2 * q];
          const position = lo < 0 ? none++ : heapI[lo]++;
          queryOrder[position] = q;
          queryRank[q] = position;
        }
      },
    },

    // The queries at a unit's positions of the leaf order, each walked on its own (`neighbors.c` `query_walk`), their
    // rows written at their positions. Answers the distances evaluated.
    query: {
      units: S => S.queryUnits,
      scratch: ['heapD', 'heapI', 'rowD', 'rowI', 'stamp'],
      sends: (S, b) => b.walkIndices + b.walkDistances,
      weight: (S, a, u) => queryRowEnd(S, u) - queryRowFirst(S, u),
      writes: (S, a, u, P, into) => {
        into.write('walkIndices', queryRowFirst(S, u) * S.kq, queryRowEnd(S, u) * S.kq);
        into.write('walkDistances', queryRowFirst(S, u) * S.kq, queryRowEnd(S, u) * S.kq);
      },
      partial: 1,
      // `CALL_ROWS` queries a step.
      run(c, u, a) {
        const m = a[0];
        const { n, d, k, kappa, kq, kappaQ } = c.S;
        const to = queryRowEnd(c.S, u);
        const position = queryRowFirst(c.S, u) + c.step * CALL_ROWS;
        if (position >= to) return undefined;
        // A walk's marks are its query's position: none is held by a reference position when the unit starts.
        if (c.step === 0) c.v.stamp.fill(0, 0, m);
        // The bound on a distance, squared as the distances are, in one float64 product every engine rounds alike.
        const reach = 1 + c.params.epsilon;
        const { at } = c;
        c.part[0] += c.x.query_walk(
          at.latent, d, at.pi, at.queryOrder, at.queryLeaves, at.indices0, kappa, k, kq, kappaQ, reach * reach, position, Math.min(to, position + CALL_ROWS), n,
          at.walkIndices, at.walkDistances, at.stamp, at.heapD, at.heapI, at.rowD, at.rowI
        );
        return position + CALL_ROWS < to ? AGAIN : undefined;
      },
    },

    // The walked rows back in the queries' own order: query queryOrder[p]'s row from position p's.
    queryPlace: {
      units: S => S.queryUnits,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c, u) {
        const { kq } = c.S;
        const { queryOrder, walkIndices, walkDistances, knnIndices, knnDistances } = c.v;
        const to = queryRowEnd(c.S, u);
        for (let p = queryRowFirst(c.S, u); p < to; p++) {
          const out = queryOrder[p] * kq;
          for (let e = 0; e < kq; e++) {
            knnIndices[out + e] = walkIndices[p * kq + e];
            knnDistances[out + e] = walkDistances[p * kq + e];
          }
        }
      },
    },

    // The exact neighbours among the reference of a sample of the query rows against their walked rows: for each,
    // its recall and its distance ratio, as `recall` makes them of the cells of a search without queries. A query row
    // that is not finite has neither.
    queryRecall: {
      units: S => S.querySampleUnits,
      scratch: ['exactCount', 'exactD', 'exactI', 'head', 'sampleLimit', 'sampleRows'],
      sends: () => 0,
      writes: () => {},
      partial: 2 * SAMPLE_UNIT,
      merged: 5,
      merge: mergeSample,
      // A stretch of the reference searched a step, and the sample's numbers after the last.
      run(c, u, a) {
        const m = a[0];
        const { n, d, kq, seed, queries, querySample } = c.S;
        const { pi, sampleRows, sampleLimit, exactI, exactD, exactCount, queryRank, walkIndices, walkDistances } = c.v;
        if (c.step === 0) c.part.fill(-1);
        const first = u * SAMPLE_UNIT;
        const sampled = Math.min(querySample, first + SAMPLE_UNIT) - first;
        if (sampled <= 0 || m === 0) return undefined;
        if (c.step === 0) {
          const key = key3(seed, DRAWS.querySample, 0);
          for (let t = 0; t < sampled; t++) {
            // One query row of each of `querySample` equal stretches of the queries.
            const lo = Math.floor(((first + t) * queries) / querySample);
            const hi = Math.floor(((first + t + 1) * queries) / querySample);
            const row = lo + below(draw(key, first + t), hi - lo);
            sampleRows[t] = n + row;
            // The walk's own last distance bounds the exact one: only rows within it are looked at.
            const last = queryRank[row] * kq + kq - 1;
            sampleLimit[t] = walkIndices[last] >= 0 ? walkDistances[last] : Infinity;
            exactCount[t] = 0;
          }
        }
        const stretch = Math.max(EXACT_BLOCK, Math.ceil(EXACT_CALL_DISTANCES / sampled / EXACT_BLOCK) * EXACT_BLOCK);
        const from = c.step * stretch;
        c.x.exact_rows(
          c.at.latent, d, kq, c.at.pi, nonePointer(c.at.latent), c.at.sampleRows, 0, sampled, from, Math.min(m, from + stretch),
          c.at.sampleLimit, c.at.exactI, c.at.exactD, 0, c.at.exactCount, c.at.head
        );
        if (from + stretch < m) return AGAIN;
        const wanted = Math.min(kq, m);
        for (let t = 0; t < sampled; t++) {
          const row = queryRank[sampleRows[t] - n] * kq;
          // A finite query row has at least one neighbour where the reference has a cell.
          if (walkIndices[row] < 0) continue;
          let hits = 0;
          let found = 0;
          let exact = 0;
          for (let e = 0; e < exactCount[t]; e++) {
            const cell = pi[exactI[t * kq + e]];
            for (let h = row; h < row + kq; h++) {
              if (walkIndices[h] === cell) {
                hits++;
                break;
              }
            }
            if (walkIndices[row + e] < 0) continue;
            found += Math.sqrt(walkDistances[row + e]);
            exact += Math.sqrt(exactD[t * kq + e]);
          }
          c.part[2 * t] = hits / wanted;
          c.part[2 * t + 1] = exact > 0 ? found / exact : -1;
        }
        return undefined;
      },
    },

    // The lists back in the cells' own order: row pi[p] from row p, its cells renamed by pi.
    remap: {
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c, u, a) {
        const m = a[0];
        const { k, kappa } = c.S;
        const { pi, indices0, distances0, knnIndices, knnDistances } = c.v;
        const to = unitRowEnd(c.S, u);
        for (let p = unitRowFirst(c.S, u); p < to; p++) {
          const out = pi[p] * k;
          const row = p * kappa;
          for (let e = 0; e < k; e++) {
            const j = p < m ? indices0[row + e] : -1;
            knnIndices[out + e] = j < 0 ? -1 : pi[j];
            knnDistances[out + e] = j < 0 ? Infinity : distances0[row + e];
          }
        }
      },
    },
  },

  *plan(S, params) {
    const m = (yield ['finite'])[0];
    const cuts = yield ['orderTop', m];
    yield ['orderSub', ...cuts];
    yield ['permute'];
    let evaluations = 0;
    for (let first = 0; first < S.trees; first += S.batch) {
      const count = Math.min(S.batch, S.trees - first);
      yield ['trees', first, count, m];
      evaluations += (yield ['init', first, count, m])[0];
    }
    let rounds = 0;
    while (rounds < S.rounds) {
      yield ['reverse', rounds, m];
      const [updates, evaluated] = yield ['join', rounds, m];
      rounds++;
      evaluations += evaluated;
      if (updates < params.delta * m * S.kappa) break;
    }
    if (rounds & 1) yield ['settle', m];
    if (S.queries > 0) {
      const [queriesFinite] = yield ['queryLeaves', m];
      yield ['queryOrder', m];
      const [walked] = yield ['query', m];
      yield ['queryPlace'];
      const [recallMean, recallP1, recallSampled, distanceRatioMean, distanceRatioMost] = yield ['queryRecall', m];
      return {
        summary: {
          cells: queriesFinite, nonFinite: S.queries - queriesFinite, references: m, referencesNonFinite: S.n - m,
          rounds, evaluations: evaluations + walked, recallMean, recallP1, recallSampled, distanceRatioMean, distanceRatioMost,
        },
      };
    }
    const [recallMean, recallP1, recallSampled, distanceRatioMean, distanceRatioMost] = yield ['recall', m];
    yield ['remap', m];
    return { summary: { cells: m, nonFinite: S.n - m, rounds, evaluations, recallMean, recallP1, recallSampled, distanceRatioMean, distanceRatioMost } };
  },

  // Shared memory: every worker the pool has. Handed over, each worker holds the whole run and
  // sends the rows it wrote to every other: past six the sending outweighs the computing in the
  // engine that hands buffers over slowest, and the count is one for every engine.
  workers: (transport, poolSize) => (transport === 'shared' ? poolSize : Math.min(poolSize, HANDED_WORKERS_MOST)),

  // Coordinates read, about: a distance or a projection is d of them. The rounds a latent takes
  // and what a round evaluates follow the data, so `reverse` and `join` are what the measured
  // latents took; a price is corrected by the rates of the runs a machine has made.
  work(S) {
    const { n, d, k, kappa, join, trees, leafSize, sample } = S;
    let depth = 0;
    for (let size = n; size > leafSize; size = Math.ceil(size / 2)) depth++;
    // The trees are built and searched a batch a call; a round reverses and joins once each, at most every round.
    const batches = Math.ceil(trees / S.batch);
    return [
      { phase: 'finite', count: n * d, calls: 1 },
      { phase: 'orderTop', count: n * d * Math.min(depth, TREE_TOP_LEVELS), calls: 1 },
      { phase: 'orderSub', count: n * d * Math.max(0, depth - TREE_TOP_LEVELS), calls: 1 },
      { phase: 'permute', count: n * d, calls: 1 },
      { phase: 'trees', count: trees * n * d * depth, calls: batches },
      // A leaf's cell evaluated is a distance, and its place found in a list of kappa.
      { phase: 'init', count: trees * n * leafSize * (d + kappa), calls: batches },
      { phase: 'reverse', count: ROUNDS_EXPECTED * REVERSE_RANGES * n * kappa, calls: S.rounds },
      { phase: 'join', count: 8 * n * d * join * Math.sqrt(join), calls: S.rounds },
      // The last round's lists copied into place, both of them.
      { phase: 'settle', count: 2 * n * kappa, calls: 1 },
      // With queries: a query's leaf is a descent of the order tree, a projection a level; a walk evaluates about as
      // many cells as the lists it walks bring (about kappaQ lists of k); the rows are sorted by leaf and put back;
      // and the sample of query rows is searched exactly over the reference. The reference's own lists are not
      // sampled nor remapped.
      ...(S.queries > 0
        ? [
          { phase: 'queryLeaves', count: S.queries * d * depth, calls: 1 },
          { phase: 'queryOrder', count: S.queries + n, calls: 1 },
          { phase: 'query', count: S.queries * d * S.kappaQ * k, calls: 1 },
          { phase: 'queryPlace', count: S.queries * S.kq, calls: 1 },
          { phase: 'queryRecall', count: S.querySample * n * d, calls: 1 },
        ]
        : [
          { phase: 'recall', count: sample * n * d, calls: 1 },
          { phase: 'remap', count: n * k, calls: 1 },
        ]),
    ];
  },

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
  // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
  // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
  // own (the queries' phases: Suo's query cells against its reference); the forest's lists (`init`), what Suo measured
  // at k 15 to 91 (developer doc 40, the neighbor search). The first run's own rates take their place.
  rates: {
    shared: { finite: 3.3, orderTop: 0.74, orderSub: 1.9, permute: 2.1, trees: 0.66, init: 0.36, reverse: 3.2, join: 0.76, settle: 2.9, recall: 0.081, remap: 25, queryLeaves: 3, queryOrder: 6.2, query: 1.7, queryPlace: 8.3, queryRecall: 0.054 },
    handed: { finite: 5.7, orderTop: 0.74, orderSub: 2, permute: 2.7, trees: 0.77, init: 0.34, reverse: 3.5, join: 0.75, settle: 5.9, recall: 0.073, remap: 50, queryLeaves: 4.7, queryOrder: 8, query: 1.9, queryPlace: 22, queryRecall: 0.056 },
  },

  examples: [
    {
      name: 'clusters, two batches of trees, rounds that end by themselves',
      params: { d: 13, k: 6, kappa: 9, join: 9, trees: 20, leafSize: 12, rounds: 12, delta: 0.001, seed: 7 },
      inputs: rng => ({ latent: exampleLatent(rng, 700, 13) }),
    },
    {
      name: 'many neighbours, a round joining fewer columns than it searches',
      params: { d: 9, k: 24, kappa: 24, join: 11, trees: 6, leafSize: 16, rounds: 12, delta: 0.001, seed: 4 },
      inputs: rng => ({ latent: exampleLatent(rng, 640, 9) }),
    },
    {
      name: 'duplicate cells, rows that are not finite, one round',
      params: { d: 7, k: 5, kappa: 5, join: 5, trees: 3, leafSize: 8, rounds: 1, delta: 0.001, seed: 1 },
      inputs: rng => {
        const latent = exampleLatent(rng, 300, 7);
        // Forty copies of one cell, more than a list holds, and three rows that are no cells.
        for (let copy = 0; copy < 40; copy++) latent.copyWithin((20 + 6 * copy) * 7, 0, 7);
        latent[11 * 7 + 2] = NaN;
        latent[150 * 7] = Infinity;
        latent[299 * 7 + 6] = -Infinity;
        return { latent };
      },
    },
    {
      name: 'the forest alone, two dimensions, a last unit of four rows',
      params: { d: 2, k: 4, kappa: 6, join: 6, trees: 2, leafSize: 5, rounds: 0, delta: 0.001, seed: 3 },
      inputs: rng => ({ latent: exampleLatent(rng, 260, 2) }),
    },
    {
      name: 'fewer cells than neighbours',
      params: { d: 3, k: 8, kappa: 8, join: 8, trees: 2, leafSize: 2, rounds: 2, delta: 0.001, seed: 5 },
      inputs: rng => ({ latent: exampleLatent(rng, 5, 3) }),
    },
    {
      name: 'queries against clusters: copies of reference cells, rows that are not finite, two units of queries',
      params: { d: 13, k: 6, kappa: 9, join: 9, trees: 6, leafSize: 12, rounds: 12, delta: 0.001, seed: 7, queries: 300, kQuery: 5, kappaQuery: 10, epsilon: 0.1 },
      inputs: rng => ({ latent: exampleQueries(rng, 640, 300, 13) }),
    },
    {
      name: 'queries against a reference of one leaf and fewer cells than their neighbours',
      params: { d: 4, k: 2, kappa: 2, join: 2, trees: 1, leafSize: 30, rounds: 2, delta: 0.001, seed: 2, queries: 20, kQuery: 4, kappaQuery: 6, epsilon: 0 },
      inputs: rng => ({ latent: exampleQueries(rng, 3, 20, 4) }),
    },
    {
      name: 'queries and no reference cell',
      params: { d: 4, k: 3, kappa: 3, join: 3, trees: 1, leafSize: 30, rounds: 12, delta: 0.001, seed: 0, queries: 5, kQuery: 3, kappaQuery: 3, epsilon: 0.1 },
      inputs: rng => ({ latent: exampleQueries(rng, 0, 5, 4) }),
    },
    {
      name: 'one cell',
      params: { d: 4, k: 3, kappa: 3, join: 3, trees: 1, leafSize: 30, rounds: 12, delta: 0.001, seed: 0 },
      inputs: rng => ({ latent: exampleLatent(rng, 1, 4) }),
    },
    {
      name: 'no cell',
      params: { d: 4, k: 3, kappa: 3, join: 3, trees: 1, leafSize: 30, rounds: 12, delta: 0.001, seed: 0 },
      inputs: () => ({ latent: new Float32Array(0) }),
    },
  ],
});

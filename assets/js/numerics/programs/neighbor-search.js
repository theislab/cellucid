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
import { APART_WORK, EXACT_BLOCK, EXACT_CALL_DISTANCES, FINITE_PHASE, NEIGHBOR_EXACT, apartPhase, exampleLatent, nonePointer, requireApart, rowUnitOf, unitRowEnd, unitRowFirst } from './neighbor-exact.js';

/** Trees built and merged into the lists at a time: what the forest holds in memory, whatever the tree count. */
const TREE_BATCH = 16;
/**
 * Levels of a tree split one node a kernel call; the subtrees under them (2^levels) are built
 * a call each. The order tree's subtrees are units of their own.
 */
const TREE_TOP_LEVELS = 6;
const ORDER_SUBTREES = 2 ** TREE_TOP_LEVELS;
/** Rows of the lists one kernel call of a unit makes (milliseconds of work): a checkpoint follows each call. */
const CALL_ROWS = 2 ** 7;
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
 * What a round spends on a cell it compares another with beside their
 * distance and its place in a list, in coordinates read: finding it among
 * the neighbours of neighbours, and in the set of those already met.
 */
const MEETING_COORDINATES = 110;

/**
 * The distances the rounds of a search measure a cell, all of them, before
 * a run has shown them. A round compares what a cell's neighbours bring, so
 * they grow with `join` as its candidates do (`join · √join`). And they
 * follow how far the cells outgrow the forest: its trees look at `trees ·
 * leafSize` cells for each one, and every doubling of the cells past that
 * leaves the rounds as much more to find. None where the forest looks at
 * every cell. Developer doc 40, the neighbor search, has the counts of the
 * measured latents.
 */
const roundDistances = ({ n, join, trees, leafSize }) => join * Math.sqrt(join) * Math.log2(Math.max(1, n / (trees * leafSize)));

/**
 * Under this many cells the exact search is the cheaper program: where the
 * two cost the same in the engine that runs them slowest. One number for
 * every browser engine, worker count and transport, because which program
 * runs changes the result.
 */
export const EXACT_BELOW_CELLS = 5600;

/**
 * The program that searches a latent of `cells` rows.
 *
 * @param {number} cells
 * @returns {Readonly<import('../program.js').Program>}
 */
export function neighborProgramFor(cells) {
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

/** What the random draws of a run belong to: the first number under the seed. */
const DRAWS = Object.freeze({ orderTree: 0, forest: 1, sample: 2 });

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'neighbor-search': ${words}`), { code });
}

/** The first reverse range `u` holds. @param {{n: number}} S @param {number} u */
const reverseFirst = (S, u) => Math.floor((u * S.n) / REVERSE_RANGES);

/**
 * A unit of a call over the `m` finite rows weighs its rows of them: the units are every row's, and the rows with no
 * finite coordinate come last, so past the finite ones they weigh nothing, and handed over (units assigned by weight,
 * `engine/share.js`) the members share the finite rows.
 */
const finiteRows = (S, u, m) => Math.max(0, Math.min(m, unitRowEnd(S, u)) - Math.min(m, unitRowFirst(S, u)));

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
 * order the nodes are split in.
 */
function splitLevel(c, perm, tree, level) {
  const { n, d, leafSize } = c.S;
  const { top } = c.v;
  for (let node = 2 ** level - 1; node < 2 ** (level + 1) - 1; node++) {
    const lo = top[3 * node];
    const hi = top[3 * node + 1];
    const key = top[3 * node + 2];
    const mid = hi - lo > leafSize ? lo + c.x.tree_split(c.at.latent, d, perm, tree, n, lo, hi, key, c.at.vector) : hi;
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
      if (!Number.isSafeInteger(value) || value < least) refuse('neighbor-search-count', `${name} is ${String(value)}, not a whole number of ${least} or more.`);
    }
    if (kappa < k) refuse('neighbor-search-kappa', `kappa (${kappa}) is the columns searched and cannot be under k (${k}), the columns returned.`);
    if (join > kappa) refuse('neighbor-search-join', `join (${join}) is the columns of a list a round joins and cannot be over kappa (${kappa}), the columns searched.`);
    if (!(params.delta >= 0)) refuse('neighbor-search-delta', `delta is ${String(params.delta)}, not a share of 0 or more.`);
    if (lengths.latent % d !== 0) refuse('neighbor-search-latent-length', `the latent holds ${formatCountOf(lengths.latent, 'value')}, which is no whole number of rows of ${d}.`);
    const n = lengths.latent / d;
    const rowUnit = rowUnitOf(n);
    const batch = Math.min(trees, TREE_BATCH);
    // The most cells a row can meet: itself, its own entries, and the leaf-mates of a batch or
    // what its joined neighbours and reverse neighbours bring. The set is a power of two over twice that.
    const meets = 1 + kappa + Math.max(batch * leafSize, 4 * join * join);
    let setSlots = 64;
    while (setSlots < 2 * meets) setSlots *= 2;
    const sample = Math.min(RECALL_SAMPLE, n);
    return {
      n, d, k, kappa, join, trees, batch, leafSize, rounds, seed,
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
    latent: { type: 'f32', length: S.n * S.d, role: 'input', row: S.d, consumed: true },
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
    // The last lists end in the first snapshot (`settle`), so the result is written over the second, where the forest
    // was.
    knnIndices: { type: 'i32', length: S.n * S.k, role: 'output', row: S.k, over: 'perm' },
    knnDistances: { type: 'f32', length: S.n * S.k, role: 'output', row: S.k, over: 'leafOf' },
    set: { type: 'i32', length: 2 * S.setSlots, role: 'scratch' },
    rowD: { type: 'f32', length: S.kappa, role: 'scratch' },
    rowI: { type: 'i32', length: S.kappa, role: 'scratch' },
    rowF: { type: 'u8', length: S.kappa, role: 'scratch' },
    general: { type: 'i32', length: 2 * S.join, role: 'scratch' },
    generalF: { type: 'u8', length: 2 * S.join, role: 'scratch' },
    vector: { type: 'f32', length: S.d, role: 'scratch' },
    stack: { type: 'i32', length: 96, role: 'scratch' },
    // A tree's top levels as they are split (`splitLevel`).
    top: { type: 'f64', length: 3 * TOP_NODES, role: 'scratch' },
    reverseCount: { type: 'i32', length: S.reverseRows, role: 'scratch' },
    reverseD: { type: 'f32', length: S.reverseRows * S.join, role: 'scratch' },
    result: { type: 'f64', length: 2, role: 'scratch' },
    sampleRows: { type: 'i32', length: SAMPLE_UNIT, role: 'scratch' },
    sampleLimit: { type: 'f32', length: SAMPLE_UNIT, role: 'scratch' },
    exactI: { type: 'i32', length: SAMPLE_UNIT * S.k, role: 'scratch' },
    exactD: { type: 'f32', length: SAMPLE_UNIT * S.k, role: 'scratch' },
    exactCount: { type: 'i32', length: SAMPLE_UNIT, role: 'scratch' },
    head: { type: 'f32', length: EXACT_BLOCK, role: 'scratch' },
  }),

  phases: {
    finite: FINITE_PHASE,
    apart: apartPhase('latent', 'finite', 1),

    // The locality order's start (the finite rows, then the others) and the order tree's top
    // levels. Answers where each of the subtrees under them starts, and the end of the last.
    orderTop: {
      units: () => 1,
      scratch: ['top', 'vector'],
      sends: (S, b) => b.pi,
      writes: (S, a, u, P, into) => into.write('pi', 0, S.n),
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
        splitLevel(c, c.at.pi, 0, c.step);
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
      sends: (S, b) => b.pi,
      weight: (S, cuts, u) => cuts[u + 1] - cuts[u],
      writes: (S, cuts, u, P, into) => into.write('pi', cuts[u], cuts[u + 1]),
      run(c, u, cuts) {
        const { n, d, leafSize, seed } = c.S;
        // The subtree's key, by its path from the root: a node's key does not depend on who splits it.
        let key = key3(seed, DRAWS.orderTree, 0);
        for (let level = TREE_TOP_LEVELS - 1; level >= 0; level--) key = c.x.tree_child_key(key, (u >> level) & 1);
        c.x.tree_build(c.at.latent, d, c.at.pi, nonePointer(c.at.latent), 0, n, cuts[u], cuts[u + 1], key, leafSize, c.at.vector, c.at.stack);
      },
    },

    // The rows into the order.
    permute: {
      units: () => 1,
      scratch: ['vector'],
      sends: (S, b) => b.latent + b.pi,
      writes: (S, a, u, P, into) => {
        into.write('latent', 0, S.n * S.d);
        into.write('pi', 0, S.n);
      },
      run(c) {
        c.x.permute_rows(c.at.latent, c.S.n, c.S.d, c.at.pi, c.at.vector);
      },
    },

    // A batch of the forest: unit u builds tree `first + u` over the m cells, in the batch's place u.
    trees: {
      units: S => S.batch,
      // A batch's trees (`a[1]`); the last batch may hold fewer than the units.
      weight: (S, a, u) => (u < a[1] ? 1 : 0),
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
        if (step < TREE_TOP_LEVELS) {
          splitLevel(c, c.at.perm, u, step);
          return AGAIN;
        }
        const node = TOP_LEAVES + step - TREE_TOP_LEVELS;
        c.x.tree_build(c.at.latent, d, c.at.perm, c.at.leafOf, u, n, top[3 * node], top[3 * node + 1], top[3 * node + 2], leafSize, c.at.vector, c.at.stack);
        return node < TOP_NODES - 1 ? AGAIN : undefined;
      },
    },

    // The batch's leaves into the first snapshot. Answers the distances evaluated.
    init: {
      units: S => S.rowUnits,
      weight: (S, a, u) => finiteRows(S, u, a[2]),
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
      // A range of the finite rows scans every list, whatever its width; one past them scans none.
      weight: (S, a, u) => (Math.min(reverseFirst(S, u + 1), a[1]) > Math.min(reverseFirst(S, u), a[1]) ? 1 : 0),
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
      weight: (S, a, u) => finiteRows(S, u, a[1]),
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
      weight: (S, a, u) => finiteRows(S, u, a[0]),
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
      // Its sampled cells (one of every equal stretch of the `a[0]` finite rows), each an exact search of them.
      weight: (S, a, u) => (a[0] < 2 ? 0 : Math.max(0, Math.min(Math.min(S.sample, a[0]), (u + 1) * SAMPLE_UNIT) - u * SAMPLE_UNIT)),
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
    const [m, first] = yield ['finite'];
    yield* requireApart(m, first);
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
      yield ['round', rounds + 1];
      yield ['reverse', rounds, m];
      const [updates, evaluated] = yield ['join', rounds, m];
      rounds++;
      evaluations += evaluated;
      if (updates < params.delta * m * S.kappa) break;
    }
    if (rounds & 1) yield ['settle', m];
    const [recallMean, recallP1, recallSampled, distanceRatioMean, distanceRatioMost] = yield ['recall', m];
    yield ['remap', m];
    return { summary: { cells: m, nonFinite: S.n - m, rounds, evaluations, recallMean, recallP1, recallSampled, distanceRatioMean, distanceRatioMost } };
  },

  // Shared memory: every worker the pool has. Handed over, each worker holds the whole run and
  // sends the rows it wrote to every other: past six the sending outweighs the computing in the
  // engine that hands buffers over slowest, and the count is one for every engine.
  workers: (transport, poolSize) => (transport === 'shared' ? poolSize : Math.min(poolSize, HANDED_WORKERS_MOST)),

  // Coordinates read, about: a distance or a projection is d of them. The rounds a latent takes
  // and what a round evaluates follow the data, so `reverse` and `join` are the middle of what the measured
  // latents took; a price is corrected by the rates of the runs a machine has made.
  work(S) {
    const { n, d, k, kappa, trees, leafSize, sample } = S;
    let depth = 0;
    for (let size = n; size > leafSize; size = Math.ceil(size / 2)) depth++;
    // The trees are built and searched a batch a call; a round reverses and joins once each, at most every round.
    const batches = Math.ceil(trees / S.batch);
    return [
      { phase: 'finite', count: n * d, calls: 1 },
      APART_WORK(S),
      { phase: 'orderTop', count: n * d * Math.min(depth, TREE_TOP_LEVELS), calls: 1 },
      { phase: 'orderSub', count: n * d * Math.max(0, depth - TREE_TOP_LEVELS), calls: 1 },
      { phase: 'permute', count: n * d, calls: 1 },
      { phase: 'trees', count: trees * n * d * depth, calls: batches },
      // A leaf's cell evaluated is a distance, and its place found in a list of kappa.
      { phase: 'init', count: trees * n * leafSize * (d + kappa), calls: batches },
      { phase: 'reverse', count: ROUNDS_EXPECTED * REVERSE_RANGES * n * kappa, calls: S.rounds },
      { phase: 'join', count: n * roundDistances(S) * (d + kappa + MEETING_COORDINATES), calls: S.rounds },
      // The last round's lists copied into place, both of them.
      { phase: 'settle', count: 2 * n * kappa, calls: 1 },
      { phase: 'recall', count: sample * n * d, calls: 1 },
      { phase: 'remap', count: n * k, calls: 1 },
    ];
  },

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
  // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
  // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
  // own; the forest's lists (`init`), what Suo measured
  // at k 15 to 91; the rounds (`join`) and the sample's search (`recall`), the middle of the PBMC, Suo and Lung (He),
  // whose cells the forest finds least of (developer doc 40, the neighbor search). The first run's own rates take
  // their place.
  rates: {
    shared: { finite: 3.3, apart: 3.3, orderTop: 0.74, orderSub: 1.9, permute: 2.1, trees: 0.66, init: 0.36, reverse: 3.2, join: 0.3, settle: 2.9, recall: 0.16, remap: 25 },
    handed: { finite: 5.7, apart: 5.7, orderTop: 0.74, orderSub: 2, permute: 2.7, trees: 0.77, init: 0.34, reverse: 3.5, join: 0.4, settle: 5.9, recall: 0.16, remap: 8 },
  },

  rounds: { word: 'round', most: S => S.rounds, atMost: true },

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

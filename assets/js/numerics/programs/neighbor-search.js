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
 *    a cell's neighbours and reverse neighbours bring their own; a new
 *    neighbour brings all of its, an old one only its new ones. A round
 *    reads one snapshot of the lists and writes the other, so its rows are
 *    independent of each other and of who computes them. Rounds end when one
 *    changes fewer than `delta` of the entries, or after `rounds`.
 * 4. **Its own recall.** A sample of cells is searched exactly
 *    (`neighbor-exact.js`'s kernel) and compared with the lists: the summary
 *    says how many of the true neighbours were found, and how much farther
 *    the found ones are than the true ones.
 *
 * The search keeps `kappa` nearest a cell while it runs and returns the first
 * `k` of them: wider lists find the true neighbours where k alone does not
 * (the rule that sets `kappa` and `trees` is `neighborSearchParams`).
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
import { defineProgram } from '../program.js';
import { below, draw, key3 } from '../rng.js';
import { EXACT_BLOCK, EXACT_CALL_DISTANCES, FINITE_PHASE, NEIGHBOR_EXACT, exampleLatent, nonePointer, rowUnitOf, rowsOf } from './neighbor-exact.js';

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
 *   dimensions need more of it. To 2^20 cells, 20 at 24 dimensions and 30 at
 *   50; above that, 2 more at 50 dimensions (none at 24) each time the cells
 *   double. Never under `k`.
 * - `trees`: to 2^20 cells, 16 at 24 dimensions and 24 at 50. Above that the
 *   count doubles as the cells do: once for every three doublings of the
 *   cells at 24 dimensions, once for every one at 50.
 *
 * More cells need more work a cell for the same recall, much more where the
 * dimensions are many. Neither number falls as the cells grow, so a part of
 * a dataset never costs more than the whole.
 *
 * @param {{cells: number, dimensions: number, k: number}} latent - `k`: the
 *   other cells returned a cell
 * @returns {{d: number, k: number, kappa: number, trees: number, leafSize: number, rounds: number, delta: number}}
 */
export function neighborSearchParams({ cells, dimensions, k }) {
  const share = Math.min(1, Math.max(0, (dimensions - 24) / (50 - 24)));
  let cellDoublings = 0;
  for (let size = 2 ** 20; size < cells; size *= 2) cellDoublings++;
  const kappa = Math.max(k, Math.round(20 + 10 * share + 2 * share * cellDoublings));
  const trees = Math.round(16 + 8 * share) * 2 ** Math.ceil(cellDoublings / (3 - 2 * share));
  return { d: dimensions, k, kappa, trees, leafSize: 30, rounds: 12, delta: 0.001 };
}

/** What the random draws of a run belong to: the first number under the seed. */
const DRAWS = Object.freeze({ orderTree: 0, forest: 1, sample: 2 });

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'neighbor-search': ${words}`);
}

/**
 * The rows of row unit `u` among the first `m`.
 *
 * @returns {[number, number]}
 */
const rowsUnder = (S, u, m) => [Math.min(m, u * S.rowUnit), Math.min(m, (u + 1) * S.rowUnit)];

/**
 * The rows `[from, to)` of reverse range `u`.
 *
 * @returns {[number, number]}
 */
const reverseRowsOf = (S, u) => [Math.floor((u * S.n) / REVERSE_RANGES), Math.floor(((u + 1) * S.n) / REVERSE_RANGES)];

/**
 * The same rows of several buffers of `width` elements a row, as a unit's writes.
 *
 * @param {string[]} names
 * @param {[number, number]} rows
 * @param {number} width
 * @returns {Array<[string, number, number]>}
 */
const rowWrites = (names, [from, to], width) => names.map(name => [name, from * width, to * width]);

/**
 * A tree's top levels over the cells `[0, m)` of tree `tree` of `perm`: one
 * level a step, a checkpoint after each. Answers the nodes under them, in
 * the order of their cells: `{ lo, hi, key }`, a node that was small enough
 * to be a leaf whole in its first child. Whoever builds the subtrees
 * (`tree_build`) gets the tree one call would have built: a node draws under
 * its own key, whatever the order the nodes are split in.
 */
function* topLevels(c, perm, tree, m, rootKey) {
  const { n, d, leafSize } = c.S;
  let nodes = [{ lo: 0, hi: m, key: rootKey }];
  for (let level = 0; level < TREE_TOP_LEVELS; level++) {
    const under = [];
    for (const { lo, hi, key } of nodes) {
      const mid = hi - lo > leafSize ? lo + c.x.tree_split(c.at.latent, d, perm, tree, n, lo, hi, key, c.at.vector) : hi;
      under.push({ lo, hi: mid, key: c.x.tree_child_key(key, 0) }, { lo: mid, hi, key: c.x.tree_child_key(key, 1) });
    }
    nodes = under;
    yield;
  }
  return nodes;
}

/**
 * What a call of the recall phase answers, from its units' partials (two
 * numbers a sampled cell: its recall and its distance ratio, each -1 where
 * the cell has none): the mean and the 1st percentile of the recalls, how
 * many cells were sampled, and the mean and the largest of the distance
 * ratios.
 */
function mergeSample(parts, units, out) {
  const recalls = parts.filter((value, at) => at % 2 === 0 && value >= 0).sort();
  const ratios = parts.filter((value, at) => at % 2 === 1 && value >= 0);
  const meanOf = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  out[0] = recalls.length > 0 ? meanOf(recalls) : 1;
  out[1] = recalls.length > 0 ? recalls[Math.floor(recalls.length / 100)] : 1;
  out[2] = recalls.length;
  out[3] = ratios.length > 0 ? meanOf(ratios) : 1;
  out[4] = ratios.reduce((most, value) => Math.max(most, value), 1);
}

export const NEIGHBOR_SEARCH = defineProgram({
  id: 'neighbor-search',
  wasm: true,

  shape(params, lengths) {
    const { d, k, kappa, trees, leafSize, rounds, seed } = params;
    for (const [name, value, least] of /** @type {const} */ ([['d', d, 1], ['k', k, 1], ['kappa', kappa, 1], ['trees', trees, 1], ['leafSize', leafSize, 2], ['rounds', rounds, 0], ['seed', seed, 0]])) {
      if (!Number.isSafeInteger(value) || value < least) refuse(`${name} is ${String(value)}, not a whole number of ${least} or more.`);
    }
    if (kappa < k) refuse(`kappa (${kappa}) is the columns searched and cannot be under k (${k}), the columns returned.`);
    if (!(params.delta >= 0)) refuse(`delta is ${String(params.delta)}, not a share of 0 or more.`);
    if (lengths.latent % d !== 0) refuse(`the latent holds ${formatCountOf(lengths.latent, 'value')}, which is no whole number of rows of ${d}.`);
    const n = lengths.latent / d;
    const rowUnit = rowUnitOf(n);
    const batch = Math.min(trees, TREE_BATCH);
    // The most cells a row can meet: itself, its own entries, and the leaf-mates of a batch or
    // what its neighbours and reverse neighbours bring. The set is a power of two over twice that.
    const meets = 1 + kappa + Math.max(batch * leafSize, 4 * kappa * kappa);
    let setSlots = 64;
    while (setSlots < 2 * meets) setSlots *= 2;
    const sample = Math.min(RECALL_SAMPLE, n);
    return {
      n, d, k, kappa, trees, batch, leafSize, rounds, seed,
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
    reverseIndices: { type: 'i32', length: S.n * S.kappa, role: 'state' },
    reverseFlags: { type: 'u8', length: S.n * S.kappa, role: 'state' },
    // The last lists end in the first snapshot (`settle`), so the result is written over the second.
    knnIndices: { type: 'i32', length: S.n * S.k, role: 'output', row: S.k, over: 'perm' },
    knnDistances: { type: 'f32', length: S.n * S.k, role: 'output', row: S.k, over: 'leafOf' },
    set: { type: 'i32', length: 2 * S.setSlots, role: 'scratch' },
    rowD: { type: 'f32', length: S.kappa, role: 'scratch' },
    rowI: { type: 'i32', length: S.kappa, role: 'scratch' },
    rowF: { type: 'u8', length: S.kappa, role: 'scratch' },
    general: { type: 'i32', length: 2 * S.kappa, role: 'scratch' },
    generalF: { type: 'u8', length: 2 * S.kappa, role: 'scratch' },
    vector: { type: 'f32', length: S.d, role: 'scratch' },
    stack: { type: 'i32', length: 96, role: 'scratch' },
    reverseCount: { type: 'i32', length: S.reverseRows, role: 'scratch' },
    reverseD: { type: 'f32', length: S.reverseRows * S.kappa, role: 'scratch' },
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

    // The locality order's start (the finite rows, then the others) and the order tree's top
    // levels. Answers where each of the subtrees under them starts, and the end of the last.
    orderTop: {
      units: () => 1,
      writes: S => [['pi', 0, S.n]],
      partial: ORDER_SUBTREES + 1,
      *run(c, u, [m]) {
        const { n, seed } = c.S;
        const { pi, finite } = c.v;
        let at = 0;
        for (let i = 0; i < n; i++) if (finite[i] === 1) pi[at++] = i;
        for (let i = 0; i < n; i++) if (finite[i] === 0) pi[at++] = i;
        const nodes = yield* topLevels(c, c.at.pi, 0, m, key3(seed, DRAWS.orderTree, 0));
        nodes.forEach(({ lo }, subtree) => {
          c.part[subtree] = lo;
        });
        c.part[ORDER_SUBTREES] = m;
      },
    },

    // One subtree of the order tree: its range of the order, as the call's arguments name it.
    orderSub: {
      units: () => ORDER_SUBTREES,
      weight: (S, cuts, u) => cuts[u + 1] - cuts[u],
      writes: (S, cuts, u) => [['pi', cuts[u], cuts[u + 1]]],
      run(c, u, cuts) {
        const { n, d, leafSize, seed } = c.S;
        // The subtree's key, by its path from the root: a node's key does not depend on who splits it.
        let key = key3(seed, DRAWS.orderTree, 0);
        for (let level = TREE_TOP_LEVELS - 1; level >= 0; level--) key = c.x.tree_child_key(key, (u >> level) & 1);
        c.x.tree_build(c.at.latent, d, c.at.pi, nonePointer(c.at), 0, n, cuts[u], cuts[u + 1], key, leafSize, c.at.vector, c.at.stack);
      },
    },

    permute: {
      units: () => 1,
      writes: S => [['latent', 0, S.n * S.d], ['pi', 0, S.n]],
      run(c) {
        c.x.permute_rows(c.at.latent, c.S.n, c.S.d, c.at.pi, c.at.vector);
      },
    },

    // A batch of the forest: unit u builds tree `first + u` over the m cells, in the batch's place u.
    trees: {
      units: S => S.batch,
      writes: (S, a, u) => rowWrites(['perm', 'leafOf'], [u, u + 1], S.n),
      *run(c, u, [first, count, m]) {
        if (u >= count) return;
        const { n, d, leafSize, seed } = c.S;
        c.x.tree_identity(c.at.perm, u, n, m);
        for (const { lo, hi, key } of yield* topLevels(c, c.at.perm, u, m, key3(seed, DRAWS.forest, first + u))) {
          c.x.tree_build(c.at.latent, d, c.at.perm, c.at.leafOf, u, n, lo, hi, key, leafSize, c.at.vector, c.at.stack);
          yield;
        }
      },
    },

    // The batch's leaves into the first snapshot. Answers the distances evaluated.
    init: {
      units: S => S.rowUnits,
      writes: (S, a, u) => rowWrites(['indices0', 'distances0', 'flags0'], rowsOf(S, u), S.kappa),
      partial: 1,
      *run(c, u, [first, count, m]) {
        const { n, d, kappa, setSlots } = c.S;
        const [from, to] = rowsUnder(c.S, u, m);
        for (let row = from; row < to; row += CALL_ROWS) {
          c.part[0] += c.x.init_range(
            c.at.latent, d, kappa, c.at.pi, c.at.perm, c.at.leafOf, n, m, count, first > 0 ? 1 : 0, row, Math.min(to, row + CALL_ROWS),
            c.at.indices0, c.at.distances0, c.at.flags0, c.at.set, setSlots, c.at.rowD, c.at.rowI, c.at.rowF
          );
          yield;
        }
      },
    },

    // The reverse lists of a round, from the snapshot the round reads.
    reverse: {
      units: () => REVERSE_RANGES,
      writes: (S, a, u) => rowWrites(['reverseIndices', 'reverseFlags'], reverseRowsOf(S, u), S.kappa),
      *run(c, u, [round, m]) {
        const { kappa } = c.S;
        const [start, end] = reverseRowsOf(c.S, u);
        const from = Math.min(start, m);
        const to = Math.min(end, m);
        if (to === from) return;
        const s = round & 1;
        c.v.reverseCount.fill(0, 0, to - from);
        const step = Math.ceil(REVERSE_CALL_ENTRIES / kappa);
        for (let s0 = 0; s0 < m; s0 += step) {
          c.x.reverse_scan(
            kappa, kappa, c.at.pi, c.at[`indices${s}`], c.at[`distances${s}`], c.at[`flags${s}`], s0, Math.min(m, s0 + step),
            from, to, c.at.reverseIndices, c.at.reverseFlags, c.at.reverseCount, c.at.reverseD
          );
          yield;
        }
        c.x.reverse_end(kappa, from, to, c.at.reverseIndices, c.at.reverseFlags, c.at.reverseCount);
      },
    },

    // A round: reads snapshot `round & 1`, writes the other. Answers the new entries and the distances evaluated.
    join: {
      units: S => S.rowUnits,
      writes: (S, [round], u) => {
        const t = 1 - (round & 1);
        return rowWrites([`indices${t}`, `distances${t}`, `flags${t}`], rowsOf(S, u), S.kappa);
      },
      partial: 2,
      *run(c, u, [round, m]) {
        const { d, kappa, setSlots } = c.S;
        const [from, to] = rowsUnder(c.S, u, m);
        const s = round & 1;
        const t = 1 - s;
        for (let row = from; row < to; row += CALL_ROWS) {
          c.x.join_range(
            c.at.latent, d, kappa, kappa, c.at.pi, c.at[`indices${s}`], c.at[`distances${s}`], c.at[`flags${s}`],
            c.at.reverseIndices, c.at.reverseFlags, row, Math.min(to, row + CALL_ROWS), c.at[`indices${t}`], c.at[`distances${t}`], c.at[`flags${t}`],
            c.at.set, setSlots, c.at.rowD, c.at.rowI, c.at.rowF, c.at.general, c.at.generalF, c.at.result
          );
          c.part[0] += c.v.result[0];
          c.part[1] += c.v.result[1];
          yield;
        }
      },
    },

    // The lists of an odd number of rounds, from the second snapshot into the first.
    settle: {
      units: S => S.rowUnits,
      writes: (S, a, u) => rowWrites(['indices0', 'distances0'], rowsOf(S, u), S.kappa),
      run(c, u, [m]) {
        const [from, to] = rowsUnder(c.S, u, m);
        const { kappa } = c.S;
        c.v.indices0.set(c.v.indices1.subarray(from * kappa, to * kappa), from * kappa);
        c.v.distances0.set(c.v.distances1.subarray(from * kappa, to * kappa), from * kappa);
      },
    },

    // The exact neighbours of the sample's cells against the lists. For each cell: its recall
    // (the share of its true neighbours its row holds) and its distance ratio (the sum of its
    // row's distances over the sum of its true neighbours': 1 when the row is as near as the
    // truth, whichever cells it holds).
    recall: {
      units: S => S.sampleUnits,
      writes: () => [],
      partial: 2 * SAMPLE_UNIT,
      merged: 5,
      merge: mergeSample,
      *run(c, u, [m]) {
        const { d, k, kappa, seed } = c.S;
        const { sampleRows, sampleLimit, exactI, exactD, exactCount, indices0, distances0 } = c.v;
        c.part.fill(-1);
        const sampled = Math.min(c.S.sample, m);
        const first = u * SAMPLE_UNIT;
        const queries = Math.min(sampled, first + SAMPLE_UNIT) - first;
        // A cell alone has no neighbour to recall.
        if (queries <= 0 || m < 2) return;
        const wanted = Math.min(k, m - 1);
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
        const step = Math.max(EXACT_BLOCK, Math.ceil(EXACT_CALL_DISTANCES / queries / EXACT_BLOCK) * EXACT_BLOCK);
        for (let from = 0; from < m; from += step) {
          c.x.exact_rows(
            c.at.latent, d, k, c.at.pi, nonePointer(c.at), c.at.sampleRows, 0, queries, from, Math.min(m, from + step),
            c.at.sampleLimit, c.at.exactI, c.at.exactD, 0, c.at.exactCount, c.at.head
          );
          yield;
        }
        for (let t = 0; t < queries; t++) {
          const row = sampleRows[t] * kappa;
          const held = indices0.subarray(row, row + k);
          let hits = 0;
          let found = 0;
          let exact = 0;
          for (let e = 0; e < exactCount[t]; e++) {
            if (held.includes(exactI[t * k + e])) hits++;
            // Distances are compared over the entries both rows hold.
            if (held[e] < 0) continue;
            found += Math.sqrt(distances0[row + e]);
            exact += Math.sqrt(exactD[t * k + e]);
          }
          c.part[2 * t] = hits / wanted;
          // Cells whose true neighbours are all copies of them have no ratio.
          c.part[2 * t + 1] = exact > 0 ? found / exact : -1;
        }
      },
    },

    // The lists back in the cells' own order: row pi[p] from row p, its cells renamed by pi.
    remap: {
      units: S => S.rowUnits,
      writes: () => 'scattered',
      run(c, u, [m]) {
        const { k, kappa } = c.S;
        const { pi, indices0, distances0, knnIndices, knnDistances } = c.v;
        const [from, to] = rowsOf(c.S, u);
        for (let p = from; p < to; p++) {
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
    const { n, d, k, kappa, trees, leafSize, sample } = S;
    let depth = 0;
    for (let size = n; size > leafSize; size = Math.ceil(size / 2)) depth++;
    return [
      { phase: 'finite', count: n * d },
      { phase: 'orderTop', count: n * d * Math.min(depth, TREE_TOP_LEVELS) },
      { phase: 'orderSub', count: n * d * Math.max(0, depth - TREE_TOP_LEVELS) },
      { phase: 'permute', count: n * d },
      { phase: 'trees', count: trees * n * d * depth },
      { phase: 'init', count: trees * n * leafSize * d },
      { phase: 'reverse', count: ROUNDS_EXPECTED * REVERSE_RANGES * n * kappa },
      { phase: 'join', count: 8 * n * d * kappa * Math.sqrt(kappa) },
      { phase: 'recall', count: sample * n * d },
      { phase: 'remap', count: n * k },
    ];
  },

  // One worker's nanoseconds for one count of each phase's work, by how a run's arrays cross threads, for a price
  // before this machine has run the program: the middle of the three engines (measured: developer doc 40). The
  // first run's own rates take their place.
  rates: {
    shared: { finite: 3.3, orderTop: 0.95, orderSub: 1.8, permute: 3.8, trees: 0.71, init: 0.63, reverse: 4.7, join: 1.8, recall: 0.14, remap: 16 },
    handed: { finite: 4.2, orderTop: 1.2, orderSub: 2.3, permute: 4.8, trees: 0.9, init: 0.8, reverse: 5.9, join: 2.3, recall: 0.18, remap: 20 },
  },

  examples: [
    {
      name: 'clusters, two batches of trees, rounds that end by themselves',
      params: { d: 13, k: 6, kappa: 9, trees: 20, leafSize: 12, rounds: 12, delta: 0.001, seed: 7 },
      inputs: rng => ({ latent: exampleLatent(rng, 700, 13) }),
    },
    {
      name: 'duplicate cells, rows that are not finite, one round',
      params: { d: 7, k: 5, kappa: 5, trees: 3, leafSize: 8, rounds: 1, delta: 0.001, seed: 1 },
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
      params: { d: 2, k: 4, kappa: 6, trees: 2, leafSize: 5, rounds: 0, delta: 0.001, seed: 3 },
      inputs: rng => ({ latent: exampleLatent(rng, 260, 2) }),
    },
    {
      name: 'fewer cells than neighbours',
      params: { d: 3, k: 8, kappa: 8, trees: 2, leafSize: 2, rounds: 2, delta: 0.001, seed: 5 },
      inputs: rng => ({ latent: exampleLatent(rng, 5, 3) }),
    },
    {
      name: 'one cell',
      params: { d: 4, k: 3, kappa: 3, trees: 1, leafSize: 30, rounds: 12, delta: 0.001, seed: 0 },
      inputs: rng => ({ latent: exampleLatent(rng, 1, 4) }),
    },
    {
      name: 'no cell',
      params: { d: 4, k: 3, kappa: 3, trees: 1, leafSize: 30, rounds: 12, delta: 0.001, seed: 0 },
      inputs: () => ({ latent: new Float32Array(0) }),
    },
  ],
});

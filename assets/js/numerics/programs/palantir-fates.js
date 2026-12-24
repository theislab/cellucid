/**
 * @fileoverview Palantir's fates (Setty et al. 2019, "Characterization of
 * cell fate probabilities in single-cell data with Palantir", Supplementary
 * Note 1, eqs. 14–24): a Markov chain on the waypoints directed along the
 * pseudotime, its terminal states, the probability that a walk from each
 * waypoint is absorbed in each, and each cell's fate as its waypoints'
 * weighted by distance, with the entropy of that distribution.
 *
 * The details the paper leaves open are taken as Palantir 1.4.6 settles them
 * (`palantir.core._construct_markov_chain`,
 * `_terminal_states_from_markov_chain`, `_differentiation_entropy` and
 * `run_palantir`, and `palantir.utils.early_cell` with
 * `find_terminal_states`, read as a reference; GPL, and nothing of it is
 * copied):
 *
 * - **The chain's states** are the waypoints (`waypoints.js`, the rows of
 *   `D`), and each named terminal state's cell that is no waypoint.
 * - **Named terminal states**: one a category, its cell at an end of the
 *   multiscale space (`endCells`, `waypoints.js`: Palantir's `early_cell`
 *   rule, the columns in order and each column's largest cell before its
 *   smallest, the first that is of the category), a waypoint. Where no
 *   column ends in a cell of the category, Palantir's helper skips it, or,
 *   given a seed, takes its latest cell by a pseudotime from a cell of
 *   another category; here it is the category's latest cell by this
 *   pseudotime (ties to the smaller row), a state of the chain beside the
 *   waypoints, so that each category named has its fate. A cell at an end
 *   the start does not reach is no terminal state either, and the category
 *   takes its latest cell too. A category none of whose cells the start
 *   reaches has no terminal state, and its fate is 0 everywhere.
 * - **Its edges.** Each state's `knn − 1` nearest other states in the space
 *   (Palantir's `knn` counts the state itself); an edge to a neighbour at
 *   distance 0 is none. The state's scale `σ_i` is its distance to its
 *   `min(⌊knn/3⌋ − 1, 30)`-th nearest other state (at least the nearest).
 *   An edge to a neighbour `j` is kept where `τ_j ≥ τ_i − σ_i` (forward
 *   along the pseudotime, or back by less than the scale), with affinity
 *   `exp(−z²/2σ_i² − z²/2σ_j²)`; an affinity of 0 is no edge; each row is
 *   divided by its sum.
 * - **Terminal states found** (none named): the states whose stationary
 *   probability `π` is above `median(π) + 3.7190164854557084 · MAD(π)` (the
 *   normal's 0.9999 quantile about the median, the median absolute
 *   deviation unscaled as its scale), joined into the groups the chain's
 *   edges connect among them;
 *   each group's latest state, by pseudotime; each of those taken to its
 *   nearest boundary state (a column's smallest or largest state); each
 *   once, and never the start (the design's rule, where Palantir would let
 *   a group near the root make the root a terminal state).
 * - **Absorption.** The terminal states absorb; the others' probabilities
 *   of ending in each are `B = (I − Q)⁻¹ R` (eqs. 20–22), negatives (from
 *   rounding) made 0.
 * - **A cell's fates** are its waypoints' weighted as the pseudotime weighs
 *   them (`palantir-order.js`), and its entropy is `−Σ p ln p` of them, each
 *   divided by their sum (scipy's `entropy`).
 *
 * Where Cellucid says more:
 *
 * - **A MAD of 0** (more than half the states with one stationary
 *   probability: where the chain has closed parts, the states a walk leaves
 *   for good, at 0) puts the cut at the median, the limit of the rule as
 *   the deviation falls to 0, so the states a walk ends in stand out. A
 *   normal of scale 0 has no quantile in scipy, but Palantir's eigenvector
 *   is an iterative solver's and holds no exact 0, so Palantir's rule never
 *   meets the case; an exact distribution does.
 * - **The stationary distribution** is the uniform distribution moved
 *   `STATIONARY_STEPS` steps along the lazy chain `(I + P)/2`, a state with no
 *   edge out holding its own: a fixed amount of work, where Palantir asks an
 *   iterative eigensolver for the leading eigenvector (developer doc 40, the trajectory's numerics, has
 *   the steps measured against it).
 * - **Unreached and dead ends.** A state the start does not reach (no
 *   pseudotime) is in no edge; a state from which no terminal state is
 *   reached has no fate (NaN), and is left out of the absorption, so
 *   `I − Q` is never singular; a cell's fates are its weighted waypoints'
 *   that have one, normalised over those; a cell none of whose waypoints
 *   has a fate has none.
 * - **Fewer than two terminal states**: the outputs keep their shape, with
 *   the columns found (an entropy of 0 with one, NaN with none).
 * - **Ties** go to the smaller state (the start first, then by scope row):
 *   among neighbours at one distance, a group's latest state, the nearest
 *   boundary. The terminal states found are ordered by their pseudotime.
 * - The transient states are solved in the order of their pseudotime, in
 *   which the chain's edges lie near the diagonal, so the elimination makes
 *   little fill.
 *
 * Inputs: `space` (f32, n × `dims`: `waypoints.js`'s), `sources` (i32: the
 * waypoints, the rows of `D`), `pseudotime`, `nearest`, `bandwidth`
 * (`palantir-order.js`'s), `terminal` (i32, n where `named` categories are
 * named, else none: each cell's category among them, −1 for none),
 * `endCells` (i32, `named`: each named category's cell at an end of the
 * space, −1 for none; `waypoints.js`'s), and the stream `D`. Outputs:
 * `fates` (f32, n × terminal states, row-major), `entropy` (f32, n),
 * `terminals` (i32: each terminal state's cell, −1 for a named category
 * with no cell reached). Summary: `cells`, `states`, `terminals`, `found`
 * (by the chain: 1, named: 0), `noFate` (reached cells with no fate),
 * `unreachedTerminals` (named categories with no cell reached),
 * `latestTerminals` (named categories whose terminal state is their latest
 * cell, no cell at an end reached), `deadEnds` (reached states with no
 * fate), `stationaryMove` (how far the stationary distribution found is
 * from stationary: `Σ |π·P − π|`; NaN where the states are named).
 *
 * @module numerics/programs/palantir-fates
 */

import { formatCountOf } from '../../utils/format-units.js';
import { expOfNonPositive, log } from '../det-math.js';
import { rowsInput } from '../engine/handoff.js';
import { luFactor, luSolve, luWorkLength, luWorkOf } from '../linalg/lu.js';
import { medianInPlace, orderByKey } from '../order-stats.js';
import { AGAIN, defineProgram } from '../program.js';
import { unionFindJoin, unionFindReset, unionFindRoot } from '../union-find.js';
import { examplePlanted, palantirWeight } from './palantir-order.js';

/** Cells a unit holds the sums of: a cut of the data, not of the workers. */
const CELLS_A_UNIT = 2048;

/** States a unit finds the neighbours and edges of. */
const STATES_A_UNIT = 64;

/**
 * Steps of the lazy chain the uniform distribution is moved to stand for the
 * stationary one (module overview): the fewest of those measured with which
 * the terminal states found on Palantir's own chains are Palantir's
 * (developer doc 40, the trajectory's numerics).
 */
const STATIONARY_STEPS = 10_000;

/** The standard normal's 0.9999 quantile (scipy's `norm.ppf(0.9999)`): how many MADs past the median a state stands out. */
const STANDS_OUT = 3.7190164854557084;

/** The largest rank of a state's scale among its neighbours, counting itself first (Palantir's `min(⌊knn/3⌋ − 1, 30)`). */
const SCALE_RANK_MOST = 30;

/** Work a step of a long unit does, about (entries moved, multiply-adds). */
const STEP_WORK = 2 ** 20;

/** Where `absorb` and `stationary` keep their place between steps, in their scratch `cursor`: steps or columns done, rows. */
const DONE = 0;
const ROWS = 1;
const CURSOR = 2;

/** The first cell of unit `u`. @param {number} u */
const cellFirst = u => u * CELLS_A_UNIT;

/** Past the last cell of unit `u`. @param {{n: number}} S @param {number} u */
const cellEnd = (S, u) => Math.min(S.n, (u + 1) * CELLS_A_UNIT);

/** The first state of unit `u`. @param {number} u */
const stateFirst = u => u * STATES_A_UNIT;

/** Past the last state of unit `u`, of `states`. @param {number} states @param {number} u */
const stateEnd = (states, u) => Math.min(states, (u + 1) * STATES_A_UNIT);

/**
 * A unit of `neighbors` or `chain` weighs its states of the call's `states`: the units are the most states', so past
 * the call's they weigh nothing, and handed over (units assigned by weight, `engine/share.js`) the members share its
 * states.
 */
const stateWeight = (S, a, u) => Math.max(0, stateEnd(a[0], u) - stateFirst(u));

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'palantir-fates': ${words}`), { code });
}

/**
 * The rank, among a state's neighbours with the state itself first, whose
 * distance is its scale: Palantir's `min(⌊knn/3⌋ − 1, 30)`, at least 1 (the
 * nearest other state), at most the neighbours there are.
 *
 * @param {number} knn
 * @param {number} others - The state's other neighbours
 */
function scaleRankOf(knn, others) {
  return Math.min(others, Math.max(1, Math.min(Math.floor(knn / 3) - 1, SCALE_RANK_MOST)));
}

/**
 * The stationary probability past which a state stands out (module
 * overview): `median + STANDS_OUT · MAD`, the median itself where the MAD
 * is 0. The first `count` values of `ranks` are read; `scratch` (at least
 * `count`, and it may be `ranks`) is overwritten.
 *
 * @param {ArrayLike<number>} ranks
 * @param {number} count
 * @param {Float64Array} scratch
 */
function standsOutAbove(ranks, count, scratch) {
  for (let i = 0; i < count; i++) scratch[i] = ranks[i];
  const median = medianInPlace(scratch, count);
  for (let i = 0; i < count; i++) scratch[i] = Math.abs(ranks[i] - median);
  const mad = medianInPlace(scratch, count);
  return median + STANDS_OUT * mad;
}

/**
 * Whether state `i` stands out: reached, and its stationary probability
 * above the cut (`standsOutAbove`).
 *
 * @param {ArrayLike<number>} rank
 * @param {ArrayLike<number>} stateTime
 * @param {number} i
 * @param {number} above
 */
function standsOut(rank, stateTime, i, above) {
  return rank[i] > above && stateTime[i] - stateTime[i] === 0;
}

/**
 * The boundary states, into `into`: of each column of the space, the reached
 * state of smallest value and the one of largest (the smaller state of
 * equal values); −1 where no state is reached.
 *
 * @param {import('../program.js').UnitContext} c
 * @param {number} states
 * @param {Int32Array} into - 2 · dims: smallest, largest, a column
 */
function boundaryStates(c, states, into) {
  const { dims } = c.S;
  const { space, stateCell, stateTime } = c.v;
  for (let l = 0; l < dims; l++) {
    let smallest = -1;
    let largest = -1;
    for (let i = 0; i < states; i++) {
      if (!(stateTime[i] - stateTime[i] === 0)) continue;
      const value = space[stateCell[i] * dims + l];
      if (smallest < 0 || value < space[stateCell[smallest] * dims + l]) smallest = i;
      if (largest < 0 || value > space[stateCell[largest] * dims + l]) largest = i;
    }
    into[2 * l] = smallest;
    into[2 * l + 1] = largest;
  }
}

/**
 * One step of the chain: `rankNext = rank · P`, a state with no edge out
 * holding its own mass.
 *
 * @param {import('../program.js').UnitContext} c
 * @param {number} states
 */
function stepOfChain(c, states) {
  const { neighbors: width } = c.S;
  const { edge, chance, rank, rankNext } = c.v;
  rankNext.fill(0, 0, states);
  for (let i = 0; i < states; i++) {
    const mass = rank[i];
    if (mass === 0) continue;
    const row = i * width;
    if (edge[row] < 0) {
      rankNext[i] += mass;
      continue;
    }
    for (let k = 0; k < width; k++) {
      const j = edge[row + k];
      if (j < 0) break;
      rankNext[j] += mass * chance[row + k];
    }
  }
}

/**
 * The absorption's system, assembled in `absorb`'s scratch: which states
 * reach a terminal state (a search back along the edges from them), the
 * transient ones among them in the order of their pseudotime (`order`, the
 * smaller state of equal ones) with each one's row (`rowOf`: a row, −1 for a
 * state that reaches none or is not reached, `−2 − j` for terminal state
 * `j`), `I − Q` in the decomposition's work (`lu`) and `R` in `rhs`
 * (rows × `b`, row-major). Answers the rows.
 *
 * @param {import('../program.js').UnitContext} c
 * @param {number} states
 * @param {number} b
 */
function assembleAbsorption(c, states, b) {
  const { neighbors: width } = c.S;
  const { stateTime, edge, chance, terminalState, rowOf, lu, rhs, parent: queue, revStart, revFrom } = c.v;
  const order = /** @type {Int32Array} */ (c.v.order);
  // The edges reversed: revFrom[revStart[j] … revStart[j + 1]) are the states with an edge to j.
  revStart.fill(0, 0, states + 1);
  for (let i = 0; i < states; i++) {
    for (let k = 0; k < width; k++) {
      const j = edge[i * width + k];
      if (j < 0) break;
      revStart[j + 1]++;
    }
  }
  for (let j = 0; j < states; j++) revStart[j + 1] += revStart[j];
  for (let i = 0; i < states; i++) {
    for (let k = 0; k < width; k++) {
      const j = edge[i * width + k];
      if (j < 0) break;
      revFrom[revStart[j]++] = i;
    }
  }
  for (let j = states; j > 0; j--) revStart[j] = revStart[j - 1];
  revStart[0] = 0;
  // From the terminal states back along the edges: rowOf is −2 − j for terminal j, 0 for a state that reaches one.
  rowOf.fill(-1, 0, states);
  let tail = 0;
  for (let j = 0; j < b; j++) {
    const t = terminalState[j];
    if (t < 0) continue;
    rowOf[t] = -2 - j;
    queue[tail++] = t;
  }
  for (let head = 0; head < tail; head++) {
    const j = queue[head];
    for (let at = revStart[j]; at < revStart[j + 1]; at++) {
      const i = revFrom[at];
      if (rowOf[i] !== -1) continue;
      rowOf[i] = 0;
      queue[tail++] = i;
    }
  }
  // The transient states that reach one (every such state is reached: only a reached state has an edge).
  let rows = 0;
  for (let i = 0; i < states; i++) if (rowOf[i] === 0) order[rows++] = i;
  orderByKey(order, 0, rows, stateTime);
  for (let r = 0; r < rows; r++) rowOf[order[r]] = r;
  lu.fill(0, 0, rows * rows);
  rhs.fill(0, 0, rows * b);
  for (let r = 0; r < rows; r++) {
    lu[r * rows + r] = 1;
    const i = order[r];
    for (let k = 0; k < width; k++) {
      const j = edge[i * width + k];
      if (j < 0) break;
      const to = rowOf[j];
      if (to >= 0) lu[r * rows + to] -= chance[i * width + k];
      else if (to <= -2) rhs[r * b + (-2 - to)] += chance[i * width + k];
    }
  }
  return rows;
}

/**
 * Each state's fates from the solve (`rhs`, rows × `b`): a transient
 * state's row, negatives made 0; a terminal state's own; NaN for a state
 * that reaches none or is not reached. And the terminal states' cells.
 * Answers the reached states that reach no terminal state.
 *
 * @param {import('../program.js').UnitContext} c
 * @param {number} states
 * @param {number} b
 */
function placeFates(c, states, b) {
  const { fatesMost } = c.S;
  const { stateCell, stateTime, terminalState, rowOf, rhs, fateOf, terminals } = c.v;
  let deadEnds = 0;
  for (let i = 0; i < states; i++) {
    const row = rowOf[i];
    const at = i * fatesMost;
    for (let j = 0; j < b; j++) {
      if (row >= 0) {
        const value = rhs[row * b + j];
        fateOf[at + j] = value > 0 ? value : 0;
      } else fateOf[at + j] = row <= -2 ? (-2 - row === j ? 1 : 0) : NaN;
    }
    if (row === -1 && stateTime[i] - stateTime[i] === 0) deadEnds++;
  }
  for (let j = 0; j < b; j++) terminals[j] = terminalState[j] >= 0 ? stateCell[terminalState[j]] : -1;
  return deadEnds;
}

export const PALANTIR_FATES = defineProgram({
  id: 'palantir-fates',
  wasm: false,
  streams: { D: { traversals: () => 1 } },

  shape(params, lengths, { D }) {
    const { dims, knn, named } = params;
    if (!Number.isSafeInteger(dims) || dims < 1) refuse('palantir-fates-dims', `dims is the space's columns, 1 or more, not ${String(dims)}.`);
    if (!Number.isSafeInteger(knn) || knn < 2) refuse('palantir-fates-knn', `knn counts a state's neighbours with itself, 2 or more, not ${String(knn)}.`);
    if (!Number.isSafeInteger(named) || named < 0) refuse('palantir-fates-named', `named is how many terminal categories are named, 0 (found by the chain) or more, not ${String(named)}.`);
    const n = lengths.pseudotime;
    const waypoints = lengths.sources;
    if (lengths.space !== n * dims) refuse('palantir-fates-space-length', `space holds ${formatCountOf(lengths.space, 'value')}, not ${formatCountOf(n, 'cell')} of ${formatCountOf(dims, 'value')}.`);
    if (lengths.nearest !== n) refuse('palantir-fates-nearest-length', `nearest holds ${formatCountOf(lengths.nearest, 'value')}, not one a cell (${n}).`);
    if (lengths.bandwidth !== 1) refuse('palantir-fates-bandwidth', 'bandwidth is one number.');
    if (lengths.terminal !== (named > 0 ? n : 0)) refuse('palantir-fates-terminal-length', `terminal holds ${formatCountOf(lengths.terminal ?? 0, 'value')}: one a cell where categories are named, else none.`);
    if (lengths.endCells !== named) refuse('palantir-fates-end-cells-length', `endCells holds ${formatCountOf(lengths.endCells ?? 0, 'cell')}: one a named category (${named}).`);
    if (D.rows !== waypoints || D.row !== Math.max(1, n)) refuse('palantir-fates-d', `D is ${D.rows} by ${D.row}, and its rows are the waypoints (${formatCountOf(waypoints, 'waypoint')}), a column a cell (${formatCountOf(n, 'cell')}).`);
    if (waypoints === 0) refuse('palantir-fates-no-waypoint', 'there is no waypoint: the start is the first.');
    const statesMost = waypoints + named;
    return {
      n,
      dims,
      knn,
      named,
      waypoints,
      statesMost,
      // The terminal states at most: one a named category, or the boundary states, two a column.
      fatesMost: named > 0 ? named : 2 * dims,
      neighbors: knn - 1,
      blocks: D.blocks,
      blockRows: D.blockRows,
      units: Math.ceil(n / CELLS_A_UNIT),
      stateUnits: Math.ceil(statesMost / STATES_A_UNIT),
    };
  },

  buffers: S => ({
    space: { type: 'f32', length: S.n * S.dims, role: 'input', row: S.dims },
    sources: { type: 'i32', length: S.waypoints, role: 'input' },
    pseudotime: { type: 'f32', length: S.n, role: 'input' },
    nearest: { type: 'f64', length: S.n, role: 'input' },
    bandwidth: { type: 'f64', length: 1, role: 'input' },
    terminal: { type: 'i32', length: S.named > 0 ? S.n : 0, role: 'input' },
    endCells: { type: 'i32', length: S.named, role: 'input' },
    DHead: { type: 'i32', length: 4, role: 'stream', stream: 'D' },
    DRows: { type: 'f32', length: S.blockRows * Math.max(1, S.n), role: 'stream', stream: 'D' },
    // Each unit's latest cell of each named category: its pseudotime and its row.
    unitLatest: { type: 'f64', length: S.units * 2 * S.named, role: 'state' },
    // The states: each one's cell and pseudotime; each terminal state, a state (−1: none).
    stateCell: { type: 'i32', length: S.statesMost, role: 'state' },
    stateTime: { type: 'f64', length: S.statesMost, role: 'state' },
    terminalState: { type: 'i32', length: S.fatesMost, role: 'state' },
    // Each state's nearest other states (−1 past the last) and their distances, and its scale.
    neighbor: { type: 'i32', length: S.statesMost * S.neighbors, role: 'state' },
    distance: { type: 'f64', length: S.statesMost * S.neighbors, role: 'state' },
    scale: { type: 'f64', length: S.statesMost, role: 'state' },
    // The chain: each state's edges (−1 past the last) and their probabilities.
    edge: { type: 'i32', length: S.statesMost * S.neighbors, role: 'state' },
    chance: { type: 'f64', length: S.statesMost * S.neighbors, role: 'state' },
    // The stationary distribution, and the step's next one.
    rank: { type: 'f64', length: S.statesMost, role: 'state' },
    rankNext: { type: 'f64', length: S.statesMost, role: 'state' },
    // Each state's probability of ending in each terminal state (NaN: no fate).
    fateOf: { type: 'f64', length: S.statesMost * S.fatesMost, role: 'state' },
    // A unit's cells': their weights from waypoints with a fate, and the weighted fates.
    acc: { type: 'f64', length: S.units * CELLS_A_UNIT * (1 + S.fatesMost), role: 'state', owned: { by: S.units, row: CELLS_A_UNIT * (1 + S.fatesMost) } },
    // A one-unit phase's: its place between steps, a copy of the ranks, the groups, the solve's order and rows.
    cursor: { type: 'f64', length: CURSOR, role: 'scratch' },
    spare: { type: 'f64', length: S.statesMost, role: 'scratch' },
    parent: { type: 'i32', length: S.statesMost, role: 'scratch' },
    size: { type: 'i32', length: S.statesMost, role: 'scratch' },
    order: { type: 'i32', length: S.statesMost, role: 'scratch' },
    rowOf: { type: 'i32', length: S.statesMost, role: 'scratch' },
    revStart: { type: 'i32', length: S.statesMost + 1, role: 'scratch' },
    revFrom: { type: 'i32', length: S.statesMost * S.neighbors, role: 'scratch' },
    boundary: { type: 'i32', length: 2 * S.dims, role: 'scratch' },
    lu: { type: 'f64', length: luWorkLength(S.statesMost), role: 'scratch' },
    rhs: { type: 'f64', length: S.statesMost * S.fatesMost, role: 'scratch' },
    fates: { type: 'f32', length: S.n * S.fatesMost, role: 'output' },
    entropy: { type: 'f32', length: S.n, role: 'output' },
    terminals: { type: 'i32', length: S.fatesMost, role: 'output' },
  }),

  phases: {
    // Each unit's latest cell of each named category (the smaller row of equal pseudotimes).
    latest: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.unitLatest,
      writes: (S, a, u, P, into) => into.write('unitLatest', u * 2 * S.named, (u + 1) * 2 * S.named),
      run(c, u) {
        const { named } = c.S;
        const { pseudotime, terminal, unitLatest } = c.v;
        const at = u * 2 * named;
        for (let j = 0; j < named; j++) {
          unitLatest[at + 2 * j] = -Infinity;
          unitLatest[at + 2 * j + 1] = -1;
        }
        for (let i = cellFirst(u), end = cellEnd(c.S, u); i < end; i++) {
          const j = terminal[i];
          const time = pseudotime[i];
          if (j < 0 || !(time - time === 0)) continue;
          if (j >= named) refuse('palantir-fates-terminal-outside', `cell ${i} is of terminal category ${j}, and ${formatCountOf(named, 'category is', 'categories are')} named.`);
          if (time > unitLatest[at + 2 * j]) {
            unitLatest[at + 2 * j] = time;
            unitLatest[at + 2 * j + 1] = i;
          }
        }
      },
    },

    // The states: the waypoints, then each named category's cell (at an end, else its latest) that is no waypoint; and
    // the named terminal states. Answers the states, the named categories with no cell reached, and those whose cell
    // is their latest.
    states: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.stateCell + b.stateTime + b.terminalState,
      writes: (S, a, u, P, into) => {
        into.write('stateCell', 0, S.statesMost);
        into.write('stateTime', 0, S.statesMost);
        into.write('terminalState', 0, S.fatesMost);
      },
      partial: 3,
      run(c) {
        const { n, named, units, waypoints } = c.S;
        const { sources, pseudotime, terminal, endCells, unitLatest, stateCell, stateTime, terminalState } = c.v;
        for (let r = 0; r < waypoints; r++) {
          const cell = sources[r];
          if (!(Number.isSafeInteger(cell) && cell >= 0 && cell < n)) refuse('palantir-fates-waypoint-outside', `waypoint ${r} is cell ${cell}, and there are ${formatCountOf(n, 'cell')}.`);
          stateCell[r] = cell;
          stateTime[r] = pseudotime[cell];
        }
        let states = waypoints;
        let unreached = 0;
        let latest = 0;
        for (let j = 0; j < named; j++) {
          let cell = endCells[j];
          if (!(Number.isSafeInteger(cell) && cell >= -1 && cell < n) || (cell >= 0 && terminal[cell] !== j)) {
            refuse('palantir-fates-end-cell', `the end cell of terminal category ${j} is ${cell}, not one of its cells (or −1).`);
          }
          let time = cell >= 0 ? pseudotime[cell] : NaN;
          if (!(time - time === 0)) {
            cell = -1;
            time = -Infinity;
            for (let u = 0; u < units; u++) {
              const at = u * 2 * named + 2 * j;
              if (unitLatest[at] > time) {
                time = unitLatest[at];
                cell = unitLatest[at + 1];
              }
            }
            if (cell >= 0) latest++;
          }
          if (cell < 0) {
            terminalState[j] = -1;
            unreached++;
            continue;
          }
          let state = -1;
          for (let r = 0; r < waypoints && state < 0; r++) if (sources[r] === cell) state = r;
          if (state < 0) {
            state = states++;
            stateCell[state] = cell;
            stateTime[state] = time;
          }
          terminalState[j] = state;
        }
        c.part[0] = states;
        c.part[1] = unreached;
        c.part[2] = latest;
      },
    },

    // Each reached state's nearest other reached states in the space, nearest first (the smaller state of equal
    // distances), and its scale; a[0] the states, a[1] the neighbours a state takes.
    neighbors: {
      units: S => S.stateUnits,
      weight: stateWeight,
      scratch: [],
      sends: (S, b) => b.neighbor + b.distance + b.scale,
      writes: (S, a, u, P, into) => {
        const first = stateFirst(u);
        const end = stateEnd(a[0], u);
        if (first >= end) return;
        into.write('neighbor', first * S.neighbors, end * S.neighbors);
        into.write('distance', first * S.neighbors, end * S.neighbors);
        into.write('scale', first, end);
      },
      run(c, u, a) {
        const { dims, neighbors: width, knn } = c.S;
        const { space, stateCell, stateTime, neighbor, distance, scale } = c.v;
        const states = a[0];
        const take = a[1];
        for (let i = stateFirst(u), end = stateEnd(states, u); i < end; i++) {
          const row = i * width;
          neighbor.fill(-1, row, row + width);
          scale[i] = NaN;
          const ti = stateTime[i];
          if (!(ti - ti === 0)) continue;
          const from = stateCell[i] * dims;
          let held = 0;
          for (let j = 0; j < states; j++) {
            const tj = stateTime[j];
            if (j === i || !(tj - tj === 0)) continue;
            const to = stateCell[j] * dims;
            let squared = 0;
            for (let l = 0; l < dims; l++) {
              const step = space[to + l] - space[from + l];
              squared += step * step;
            }
            // Held in order of squared distance, then of state: a new one goes past every held one no farther.
            let at = held;
            if (held < take) held++;
            else if (take === 0 || !(squared < distance[row + take - 1])) continue;
            else at = take - 1;
            while (at > 0 && squared < distance[row + at - 1]) {
              distance[row + at] = distance[row + at - 1];
              neighbor[row + at] = neighbor[row + at - 1];
              at--;
            }
            distance[row + at] = squared;
            neighbor[row + at] = j;
          }
          for (let k = 0; k < held; k++) distance[row + k] = Math.sqrt(distance[row + k]);
          scale[i] = held > 0 ? distance[row + scaleRankOf(knn, held) - 1] : 0;
        }
      },
    },

    // Each reached state's edges and their probabilities (module overview); a[0] the states.
    chain: {
      units: S => S.stateUnits,
      weight: stateWeight,
      scratch: [],
      sends: (S, b) => b.edge + b.chance,
      writes: (S, a, u, P, into) => {
        const first = stateFirst(u);
        const end = stateEnd(a[0], u);
        if (first >= end) return;
        into.write('edge', first * S.neighbors, end * S.neighbors);
        into.write('chance', first * S.neighbors, end * S.neighbors);
      },
      run(c, u, a) {
        const { neighbors: width } = c.S;
        const { stateTime, neighbor, distance, scale, edge, chance } = c.v;
        for (let i = stateFirst(u), end = stateEnd(a[0], u); i < end; i++) {
          const row = i * width;
          edge.fill(-1, row, row + width);
          const cut = stateTime[i] - scale[i];
          const si = scale[i];
          let kept = 0;
          let sum = 0;
          for (let k = 0; k < width; k++) {
            const j = neighbor[row + k];
            if (j < 0) break;
            const z = distance[row + k];
            if (!(z > 0) || !(stateTime[j] >= cut)) continue;
            const sj = scale[j];
            const affinity = expOfNonPositive(-(z * z) / (si * si) * 0.5 - (z * z) / (sj * sj) * 0.5);
            if (affinity === 0) continue;
            edge[row + kept] = j;
            chance[row + kept] = affinity;
            sum += affinity;
            kept++;
          }
          for (let k = 0; k < kept; k++) chance[row + k] /= sum;
        }
      },
    },

    // The stationary distribution: the uniform one over the reached states moved STATIONARY_STEPS steps along the
    // lazy chain, a state with no edge out holding its own; a[0] the states. In steps. Answers how far it is from
    // stationary.
    stationary: {
      units: () => 1,
      scratch: ['cursor'],
      partial: 1,
      sends: (S, b) => b.rank + b.rankNext,
      writes: (S, a, u, P, into) => {
        into.write('rank', 0, a[0]);
        into.write('rankNext', 0, a[0]);
      },
      run(c, u, a) {
        const { neighbors: width } = c.S;
        const { stateTime, rank, rankNext, cursor } = c.v;
        const states = a[0];
        if (c.step === 0) {
          let reached = 0;
          for (let i = 0; i < states; i++) if (stateTime[i] - stateTime[i] === 0) reached++;
          for (let i = 0; i < states; i++) rank[i] = stateTime[i] - stateTime[i] === 0 ? 1 / reached : 0;
          cursor[DONE] = 0;
        }
        let budget = STEP_WORK;
        let done = cursor[DONE];
        for (; done < STATIONARY_STEPS && budget > 0; done++) {
          stepOfChain(c, states);
          for (let i = 0; i < states; i++) rank[i] = (rank[i] + rankNext[i]) / 2;
          budget -= states * (width + 2);
        }
        cursor[DONE] = done;
        if (done < STATIONARY_STEPS) return AGAIN;
        // How far the distribution is from stationary: Σ |x·P − x|, one more step's move.
        stepOfChain(c, states);
        for (let i = 0; i < states; i++) c.part[0] += Math.abs(rankNext[i] - rank[i]);
        return undefined;
      },
    },

    // The terminal states the chain finds (module overview); a[0] the states. Answers how many.
    terminal: {
      units: () => 1,
      scratch: ['spare', 'parent', 'size', 'order', 'boundary'],
      sends: (S, b) => b.terminalState,
      writes: (S, a, u, P, into) => into.write('terminalState', 0, S.fatesMost),
      partial: 1,
      run(c, u, a) {
        const { dims, neighbors: width } = c.S;
        const { space, stateCell, stateTime, rank, edge, terminalState, spare, parent, size, order, boundary } = c.v;
        const states = a[0];
        // The reached states' ranks, and the cut past which one stands out.
        let reached = 0;
        for (let i = 0; i < states; i++) if (stateTime[i] - stateTime[i] === 0) spare[reached++] = rank[i];
        const above = standsOutAbove(spare, reached, spare);
        // The groups the chain's edges join among the states that stand out, and each group's latest state
        // (order[root], −1 until one is seen; the smaller state of equal pseudotimes).
        unionFindReset(parent, size, states);
        for (let i = 0; i < states; i++) {
          if (!standsOut(rank, stateTime, i, above)) continue;
          for (let k = 0; k < width; k++) {
            const j = edge[i * width + k];
            if (j < 0) break;
            if (standsOut(rank, stateTime, j, above)) unionFindJoin(parent, size, i, j);
          }
        }
        order.fill(-1, 0, states);
        for (let i = 0; i < states; i++) {
          if (!standsOut(rank, stateTime, i, above)) continue;
          const root = unionFindRoot(parent, i);
          if (order[root] < 0 || stateTime[i] > stateTime[order[root]]) order[root] = i;
        }
        // Each group's latest state taken to its nearest boundary state (the smaller state of equal distances), each
        // boundary state once.
        boundaryStates(c, states, boundary);
        let found = 0;
        for (let root = 0; root < states; root++) {
          const latest = order[root];
          if (latest < 0) continue;
          let nearest = -1;
          let best = Infinity;
          for (let l = 0; l < 2 * dims; l++) {
            const candidate = boundary[l];
            if (candidate < 0) continue;
            let squared = 0;
            for (let m = 0; m < dims; m++) {
              const step = space[stateCell[candidate] * dims + m] - space[stateCell[latest] * dims + m];
              squared += step * step;
            }
            if (squared < best || (squared === best && candidate < nearest)) {
              best = squared;
              nearest = candidate;
            }
          }
          // The start is no terminal state: a walk that ends where the pseudotime begins has no fate.
          let seen = nearest <= 0;
          for (let t = 0; t < found && !seen; t++) seen = terminalState[t] === nearest;
          if (!seen) terminalState[found++] = nearest;
        }
        // Ordered by their pseudotime, the smaller state of equal ones.
        orderByKey(terminalState, 0, found, stateTime);
        c.part[0] = found;
      },
    },

    // The probability that a walk from each state ends in each terminal state; a[0] the states, a[1] the terminal
    // states. In steps: the states that reach one, `I − Q` and `R` assembled in the order of their pseudotime, the
    // elimination a range of columns a step, the solve. Answers the reached states with no fate.
    absorb: {
      units: () => 1,
      scratch: ['cursor', 'order', 'rowOf', 'lu', 'rhs', 'parent', 'revStart', 'revFrom'],
      sends: (S, b) => b.fateOf + b.terminals,
      writes: (S, a, u, P, into) => {
        into.write('fateOf', 0, S.statesMost * S.fatesMost);
        into.write('terminals', 0, S.fatesMost);
      },
      partial: 1,
      run(c, u, a) {
        const { cursor, lu, rhs } = c.v;
        const states = a[0];
        const b = a[1];
        if (c.step === 0) {
          cursor[ROWS] = assembleAbsorption(c, states, b);
          cursor[DONE] = 0;
        }
        const rows = cursor[ROWS];
        const from = cursor[DONE];
        if (from < rows) {
          // Columns until a step's work is spent, one at least.
          let to = from + 1;
          let work = luWorkOf(rows, from, to);
          while (to < rows && work + (rows - to - 1) * (rows - to - 1) <= STEP_WORK) {
            work += (rows - to - 1) * (rows - to - 1);
            to++;
          }
          luFactor(lu, rows, from, to);
          cursor[DONE] = to;
          if (to < rows) return AGAIN;
        }
        luSolve(lu, rows, rhs, b);
        c.part[0] = placeFates(c, states, b);
        return undefined;
      },
    },

    // Block a[0] of D: each reached cell's weights from the waypoints with a fate, and its weighted fates, added row
    // by row; a[1] the terminal states.
    project: {
      stream: 'D',
      reads: (S, a, u, P, into) => into.minors(cellFirst(u), cellEnd(S, u)),
      owns: ['acc'],
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('acc', u * CELLS_A_UNIT * (1 + S.fatesMost), (u + 1) * CELLS_A_UNIT * (1 + S.fatesMost)),
      run(c, u, a) {
        const { fatesMost } = c.S;
        const { DHead, DRows, pseudotime, nearest, bandwidth, fateOf, acc } = c.v;
        const width = 1 + fatesMost;
        const b = a[1];
        const h = 0.5 / (bandwidth[0] * bandwidth[0]);
        const first = cellFirst(u);
        const end = cellEnd(c.S, u);
        // The worker holds `acc` from element `c.from.acc` on: its own units' parts (`../program.js` `ownedOf`).
        const own = u * CELLS_A_UNIT * width - c.from.acc;
        if (a[0] === 0) acc.fill(0, own, own + (end - first) * width);
        const top = DHead[0];
        for (let r = top, stop = DHead[1]; r < stop; r++) {
          const fate = r * fatesMost;
          // A waypoint with no fate weighs on no cell's fates; with no terminal state, none has one.
          if (b > 0 && !(fateOf[fate] - fateOf[fate] === 0)) continue;
          const row = (r - top) * c.row.DRows - c.from.DRows;
          for (let i = first; i < end; i++) {
            const d = DRows[row + i];
            const time = pseudotime[i];
            if (!(d < Infinity) || !(time - time === 0)) continue;
            const e = palantirWeight(d, nearest[i], h);
            if (e === 0) continue;
            const at = own + (i - first) * width;
            acc[at] += e;
            for (let j = 0; j < b; j++) acc[at + 1 + j] += e * fateOf[fate + j];
          }
        }
      },
    },

    // Each cell's fates and entropy; a[0] the terminal states. Answers the reached cells with no fate.
    fates: {
      owns: ['acc'],
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.fates + b.entropy,
      writes: (S, a, u, P, into) => {
        into.write('fates', cellFirst(u) * a[0], cellEnd(S, u) * a[0]);
        into.write('entropy', cellFirst(u), cellEnd(S, u));
      },
      partial: 1,
      run(c, u, a) {
        const { fatesMost } = c.S;
        const { pseudotime, acc, fates, entropy } = c.v;
        const width = 1 + fatesMost;
        const b = a[0];
        const first = cellFirst(u);
        const own = u * CELLS_A_UNIT * width - c.from.acc;
        for (let i = first, end = cellEnd(c.S, u); i < end; i++) {
          const at = own + (i - first) * width;
          const weight = acc[at];
          const time = pseudotime[i];
          const has = weight > 0;
          if (!has && time - time === 0) c.part[0]++;
          let sum = 0;
          for (let j = 0; j < b; j++) {
            const value = has ? acc[at + 1 + j] / weight : NaN;
            fates[i * b + j] = value;
            sum += value;
          }
          // scipy's entropy: each probability over their sum, 0·ln 0 as 0; none, or a sum of 0, has none.
          let h = NaN;
          if (sum > 0) {
            h = 0;
            for (let j = 0; j < b; j++) {
              const p = (has ? acc[at + 1 + j] / weight : NaN) / sum;
              if (p > 0) h -= p * log(p);
            }
          }
          entropy[i] = h;
        }
      },
    },
  },

  *plan(S) {
    const { named, neighbors: width, blocks } = S;
    if (named > 0) yield ['latest'];
    const [states, unreachedTerminals, latestTerminals] = yield ['states'];
    yield ['neighbors', states, Math.min(width, states - 1)];
    yield ['chain', states];
    let terminals = named;
    let stationaryMove = NaN;
    if (named === 0) {
      stationaryMove = (yield ['stationary', states])[0];
      terminals = (yield ['terminal', states])[0];
    }
    const deadEnds = (yield ['absorb', states, terminals])[0];
    for (let block = 0; block < blocks; block++) yield ['project', block, terminals];
    const noFate = (yield ['fates', terminals])[0];
    return {
      summary: { cells: S.n, states, terminals, found: named === 0 ? 1 : 0, noFate, unreachedTerminals, latestTerminals, deadEnds, stationaryMove },
      lengths: { fates: S.n * terminals, terminals },
    };
  },

  // In entries, states and multiply-adds: the latest cells one a cell, the states one a waypoint, the neighbours every
  // pair of states over the space's columns, the chain one a neighbour, the stationary steps every edge of every step,
  // the terminal states' ranks and groups, the elimination at its most (`(W + b)³/3`), the projection every entry of D
  // and a fate of it, the fates one a fate of a cell.
  work: S => [
    { phase: 'latest', count: S.named > 0 ? S.n : 0, calls: S.named > 0 ? 1 : 0 },
    { phase: 'states', count: S.waypoints * (1 + S.named), calls: 1 },
    { phase: 'neighbors', count: S.statesMost * S.statesMost * (S.dims + 1), calls: 1 },
    { phase: 'chain', count: S.statesMost * S.neighbors, calls: 1 },
    { phase: 'stationary', count: S.named > 0 ? 0 : STATIONARY_STEPS * S.statesMost * (S.neighbors + 2), calls: S.named > 0 ? 0 : 1 },
    { phase: 'terminal', count: S.named > 0 ? 0 : S.statesMost * (S.neighbors + 4 * S.dims), calls: S.named > 0 ? 0 : 1 },
    { phase: 'absorb', count: luWorkOf(S.statesMost, 0, S.statesMost), calls: 1 },
    { phase: 'project', count: S.waypoints * S.n * (1 + S.fatesMost), calls: S.blocks },
    { phase: 'fates', count: S.n * S.fatesMost, calls: 1 },

  ],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of the pool, for a price before this
  // machine has run the program: what 120,000 cells and 1,200 states measured through the page's pool (developer doc
  // 40); the elimination's count is its dense bound, which the order of the pseudotime keeps far from. The first
  // run's own rates take their place.
  rates: {
    shared: { latest: 5.6, states: 439, neighbors: 1.67, chain: 66.9, stationary: 1.21, terminal: 24.3, absorb: 0.112, project: 0.245, fates: 7.43 },
    handed: { latest: 51.5, states: 1050, neighbors: 2, chain: 93.1, stationary: 1.22, terminal: 18.5, absorb: 0.111, project: 0.589, fates: 9.85 },
  },

  examples: [
    {
      name: 'a planted Y over two units, its terminal states found, D cut nine rows a block',
      params: { dims: 2, knn: 12, named: 0 },
      inputs: rng => exampleFates(rng, { n: 3000, waypoints: 80, blockRows: 9 }),
    },
    {
      name: 'the two arms named, one at its cell at an end and one at its latest, a part the start does not reach, one row a block',
      params: { dims: 2, knn: 9, named: 2 },
      inputs: rng => exampleFates(rng, { n: 500, waypoints: 30, apart: 40, named: [0.95, 0.95], ends: ['waypoint', 'none'], blockRows: 1 }),
    },
    {
      name: 'a named category with no cell reached though its cell at an end is given, one whose latest cell is no waypoint',
      params: { dims: 2, knn: 6, named: 3 },
      inputs: rng => exampleFates(rng, { n: 200, waypoints: 15, apart: 10, named: [0.9, 1.01, 0.97], ends: ['waypoint', 'unreached', 'none'], blockRows: 4 }),
    },
    {
      name: 'one cell: no terminal state stands out',
      params: { dims: 2, knn: 30, named: 0 },
      inputs: rng => exampleFates(rng, { n: 1, waypoints: 1, blockRows: 1 }),
    },
  ],
});

/**
 * An example's inputs from a planted Y (`examplePlanted`): its space, its
 * waypoints and `D`, each cell's arc length as its pseudotime, its least
 * distance to a waypoint, a bandwidth, and where categories are named
 * (`named`: for each, the arc length past which an arm's cells are in it,
 * the upper arm's for the first, the lower's for the others; past 1, the
 * part the start does not reach), each cell's, and each one's cell at an
 * end as `ends` says: `waypoint` its first waypoint, `unreached` its first
 * cell the start does not reach, `none` none.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{n: number, waypoints: number, apart?: number, named?: number[], ends?: Array<'waypoint'|'unreached'|'none'>, blockRows: number}} of
 */
function exampleFates(rng, { n, waypoints, apart = 0, named = [], ends = [], blockRows }) {
  const { sources, values, n: cells, space, time } = examplePlanted(rng, { n, waypoints, apart });
  const nearest = new Float64Array(cells).fill(Infinity);
  for (let r = 0; r < sources.length; r++) {
    for (let i = 0; i < cells; i++) if (values[r * cells + i] < nearest[i]) nearest[i] = values[r * cells + i];
  }
  const terminal = new Int32Array(named.length > 0 ? cells : 0).fill(-1);
  named.forEach((past, j) => {
    for (let i = 0; i < cells; i++) {
      const upper = i % 2 === 0;
      if (past > 1 ? i >= n : i < n && time[i] > past && upper === (j === 0)) terminal[i] = j;
    }
  });
  const endCells = Int32Array.from(named, (past, j) => {
    const of = ends[j] === 'waypoint' ? [...sources] : ends[j] === 'unreached' ? Array.from({ length: cells - n }, (_, k) => n + k) : [];
    return of.find(cell => terminal[cell] === j) ?? -1;
  });
  return {
    space,
    sources,
    pseudotime: Float32Array.from(time),
    nearest,
    bandwidth: Float64Array.of(0.05),
    terminal,
    endCells,
    D: rowsInput(values, { rows: sources.length, row: cells, blockRows }, { head: 'DHead', rows: 'DRows' }),
  };
}

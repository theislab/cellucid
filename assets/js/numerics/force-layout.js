/**
 * @fileoverview A force-directed layout of a small weighted graph
 * (Fruchterman & Reingold 1991, "Graph drawing by force-directed
 * placement", Softw. Pract. Exp. 21(11), doi:10.1002/spe.4380211102),
 * written from the paper: where PAGA's groups are placed (`pos`), and where
 * a UMAP started from a PAGA lays them out in 3D.
 *
 * The rule of a layout of a graph of groups is here once, for every program
 * that lays one out (`paga.js`, `paga-start.js`), so a record's groups lie
 * where they lie whichever of them places them: what its parameters may be
 * (`requireGroupsLayout`), which pairs are laid out and by what weight
 * (`layoutConnectivity`, `reachesThreshold`, `layoutEdges`) and the steps it
 * runs in (`forceLayoutStep`).
 *
 * In a frame of area 1, the spacing is `k = √(1/V)` for `V` nodes. Every
 * pair of nodes repels with the force `k²/d` at distance `d`, and the two
 * ends of an edge of weight `w` attract with `w·d²/k` (the paper's
 * attraction, scaled by the edge's weight). Each iteration sums every
 * node's displacement, then moves the node along it by no more than the
 * temperature, which falls in a straight line from 0.1 at the first
 * iteration towards 0 after the last. Two nodes alone with an edge of weight
 * `w` are at rest at `d = k·w^(−1/3)`.
 *
 * - **Where it starts:** each coordinate of each node is a draw of
 *   `[0, 1)` keyed by the seed, the node and the axis (`rng.js`), so a node
 *   starts where it starts whatever the others are.
 * - **Two nodes at one place** (the same draw, or pushed together) are
 *   pushed apart along the first axis as if `k·2⁻²⁰` apart: a fixed rule,
 *   no draw.
 * - **No frame.** The paper keeps nodes inside the frame; here they are left
 *   where the forces take them (a graph of several parts spreads), since
 *   the places are read relative to each other.
 *
 * Every sum is made in one order (node by node, then pair by pair in order,
 * then edge by edge), with `+ − × ÷` and `√` alone, so a layout is the same
 * bits in every engine and on any number of cores. Nothing is allocated: the
 * places and the displacements are arrays the caller holds, and the
 * iterations run in spans (`forceLayoutIterate`; `forceLayoutStep` gives
 * them), so a program can check whether it is stopped between them.
 *
 * Pure: importable in Node, a worker and the page.
 *
 * @module numerics/force-layout
 */

import { draw, key3, unit } from './rng.js';

/** How many iterations a layout takes: a recipe constant, recorded with it. */
export const FORCE_LAYOUT_ITERATIONS = 500;

/** Node pairs a step of a layout walks at most between two checkpoints (`forceLayoutStep`). */
const STEP_PAIRS = 1 << 20;

/** The temperature at the first iteration: the most a node moves in it, in units of the frame's side. */
const START_TEMPERATURE = 0.1;

/** Two nodes at one place are pushed apart as if this share of the spacing apart. */
const COINCIDENT_SHARE = 2 ** -20;

/**
 * The spacing of a layout of `nodes` nodes in a frame of area 1: `√(1/V)`.
 *
 * @param {number} nodes
 * @returns {number}
 */
export function forceLayoutSpacing(nodes) {
  return Math.sqrt(1 / nodes);
}

/**
 * The temperature of iteration `iteration` of `iterations`: the most a
 * node moves in it.
 *
 * @param {number} iteration
 * @param {number} iterations
 * @returns {number}
 */
export function forceLayoutTemperature(iteration, iterations) {
  return START_TEMPERATURE * (1 - iteration / iterations);
}

/**
 * Where each node starts: coordinate `axis` of node `node` is
 * `pos[node · dimensions + axis]`, a draw of `[0, 1)` keyed by the seed,
 * the node and the axis.
 *
 * @param {Float64Array} pos - At least `nodes · dimensions` long
 * @param {number} nodes
 * @param {number} dimensions
 * @param {number} seed
 */
export function forceLayoutStart(pos, nodes, dimensions, seed) {
  for (let node = 0; node < nodes; node++) {
    for (let axis = 0; axis < dimensions; axis++) pos[node * dimensions + axis] = unit(draw(key3(seed, node, axis), 0));
  }
}

/**
 * Iterations `[from, to)` of a layout of `iterations` in all, in place: the
 * places `pos` (row-major, `dimensions` numbers a node) after iteration
 * `to − 1`. `disp` is scratch of the same length. The edges pulled together
 * are the first `edges` of `edgeA`, `edgeB`, `edgeW`: edge `e` from node
 * `edgeA[e]` to node `edgeB[e]` with weight `edgeW[e]` (above 0; an edge of a
 * node to itself pulls nothing). Arrays and numbers alone: a call makes
 * nothing.
 *
 * @param {Float64Array} pos
 * @param {Float64Array} disp
 * @param {number} nodes
 * @param {number} dimensions
 * @param {Int32Array} edgeA
 * @param {Int32Array} edgeB
 * @param {Float64Array} edgeW
 * @param {number} edges
 * @param {number} from
 * @param {number} to
 * @param {number} iterations
 */
export function forceLayoutIterate(pos, disp, nodes, dimensions, edgeA, edgeB, edgeW, edges, from, to, iterations) {
  const k = forceLayoutSpacing(nodes);
  const k2 = k * k;
  const nudge = k * COINCIDENT_SHARE;
  const values = nodes * dimensions;
  for (let iteration = from; iteration < to; iteration++) {
    disp.fill(0, 0, values);
    // Every pair repels: k²/d along the line between them.
    for (let v = 0; v < nodes; v++) {
      const at = v * dimensions;
      for (let u = v + 1; u < nodes; u++) {
        const other = u * dimensions;
        let d2 = 0;
        for (let axis = 0; axis < dimensions; axis++) {
          const delta = pos[at + axis] - pos[other + axis];
          d2 += delta * delta;
        }
        if (d2 === 0) {
          // As if `nudge` apart along the first axis: a force k²/nudge pushing v up it and u down it.
          const push = k2 / nudge;
          disp[at] += push;
          disp[other] -= push;
          continue;
        }
        // (delta / d) · (k² / d) for each axis.
        const factor = k2 / d2;
        for (let axis = 0; axis < dimensions; axis++) {
          const push = (pos[at + axis] - pos[other + axis]) * factor;
          disp[at + axis] += push;
          disp[other + axis] -= push;
        }
      }
    }
    // Each edge attracts: w·d²/k along the line between its ends.
    for (let e = 0; e < edges; e++) {
      const a = edgeA[e] * dimensions;
      const b = edgeB[e] * dimensions;
      if (a === b) continue;
      let d2 = 0;
      for (let axis = 0; axis < dimensions; axis++) {
        const delta = pos[a + axis] - pos[b + axis];
        d2 += delta * delta;
      }
      if (d2 === 0) continue;
      // (delta / d) · (w · d² / k) for each axis.
      const factor = (edgeW[e] * Math.sqrt(d2)) / k;
      for (let axis = 0; axis < dimensions; axis++) {
        const pull = (pos[a + axis] - pos[b + axis]) * factor;
        disp[a + axis] -= pull;
        disp[b + axis] += pull;
      }
    }
    // Each node moves along its displacement, no further than the temperature.
    const temperature = forceLayoutTemperature(iteration, iterations);
    for (let v = 0; v < nodes; v++) {
      const at = v * dimensions;
      let length2 = 0;
      for (let axis = 0; axis < dimensions; axis++) length2 += disp[at + axis] * disp[at + axis];
      if (length2 === 0) continue;
      const length = Math.sqrt(length2);
      const step = (length < temperature ? length : temperature) / length;
      for (let axis = 0; axis < dimensions; axis++) pos[at + axis] += disp[at + axis] * step;
    }
  }
}

/**
 * Step `step` of a layout of `iterations` in all, from where each node
 * starts (`forceLayoutStart`, at step 0): as many iterations as walk about
 * `STEP_PAIRS` pairs of nodes, one at least. The arguments are
 * `forceLayoutStart`'s and `forceLayoutIterate`'s.
 *
 * @param {Float64Array} pos
 * @param {Float64Array} disp
 * @param {number} nodes
 * @param {number} dimensions
 * @param {Int32Array} edgeA
 * @param {Int32Array} edgeB
 * @param {Float64Array} edgeW
 * @param {number} edges
 * @param {number} step
 * @param {number} iterations
 * @param {number} seed
 * @returns {boolean} Whether iterations are left: the next step runs them
 */
export function forceLayoutStep(pos, disp, nodes, dimensions, edgeA, edgeB, edgeW, edges, step, iterations, seed) {
  if (step === 0) forceLayoutStart(pos, nodes, dimensions, seed);
  const span = Math.max(1, Math.floor(STEP_PAIRS / Math.max(1, nodes * nodes)));
  const from = step * span;
  const to = Math.min(iterations, from + span);
  forceLayoutIterate(pos, disp, nodes, dimensions, edgeA, edgeB, edgeW, edges, from, to, iterations);
  return to < iterations;
}

/**
 * A pair's connectivity as a layout of groups reads it: the float32 a
 * record of the groups holds it as wherever it is read from
 * (`data/anndata/paga-record.js`), so PAGA computing it in float64 lays its
 * groups out by the same numbers as a start reading the record it wrote.
 *
 * @param {number} connectivity
 * @returns {number}
 */
function layoutConnectivity(connectivity) {
  return Math.fround(connectivity);
}

/**
 * Whether a pair of groups joined with `connectivity` is laid out, and
 * counted as an edge: at the threshold it is, its connectivity read as a
 * layout reads it (`layoutConnectivity`).
 *
 * @param {number} connectivity
 * @param {number} threshold
 * @returns {boolean}
 */
export function reachesThreshold(connectivity, threshold) {
  return layoutConnectivity(connectivity) >= threshold;
}

/**
 * The edges a graph of groups is laid out over: of its first `pairs` pairs
 * (`fromA`, `fromB`, joined with `fromW`), those that reach `threshold`, in
 * their order, each pulled by its connectivity as a layout reads it
 * (`layoutConnectivity`), into the first elements of `edgeA`, `edgeB`,
 * `edgeW`. Those may be the arrays the pairs are read from.
 *
 * @param {ArrayLike<number>} fromA
 * @param {ArrayLike<number>} fromB
 * @param {ArrayLike<number>} fromW
 * @param {number} pairs
 * @param {number} threshold
 * @param {Int32Array} edgeA
 * @param {Int32Array} edgeB
 * @param {Float64Array} edgeW
 * @returns {number} How many they are
 */
export function layoutEdges(fromA, fromB, fromW, pairs, threshold, edgeA, edgeB, edgeW) {
  let edges = 0;
  for (let pair = 0; pair < pairs; pair++) {
    if (!reachesThreshold(fromW[pair], threshold)) continue;
    edgeA[edges] = fromA[pair];
    edgeB[edges] = fromB[pair];
    edgeW[edges++] = layoutConnectivity(fromW[pair]);
  }
  return edges;
}

/**
 * The parameters of a layout of a graph of groups, checked; `refuse` throws
 * the words, as the program that takes them says who refuses.
 *
 * @param {{dimensions: number, iterations: number, threshold: number, seed: number}} params
 * @param {(code: string, words: string) => never} refuse - By the rule's code
 */
export function requireGroupsLayout({ dimensions, iterations, threshold, seed }, refuse) {
  if (dimensions !== 2 && dimensions !== 3) refuse('groups-layout-dimensions', `groups are laid out in 2 or 3 dimensions, not ${String(dimensions)}.`);
  if (!Number.isSafeInteger(iterations) || iterations < 1) refuse('groups-layout-iterations', `iterations is a whole number of 1 or more, not ${String(iterations)}.`);
  if (typeof threshold !== 'number' || !(threshold > 0 && threshold <= 1)) refuse('groups-layout-threshold', `threshold is a connectivity above 0 and at most 1, not ${String(threshold)}.`);
  if (!Number.isSafeInteger(seed) || seed < 0) refuse('groups-layout-seed', `seed is a whole number of 0 or more, not ${String(seed)}.`);
}

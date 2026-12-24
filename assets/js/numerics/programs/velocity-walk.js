/**
 * @fileoverview The walk a cell takes along its velocity on its neighbor
 * graph (CellRank's `VelocityKernel` and `ConnectivityKernel`, summed): from
 * each cell, the chance of each of its neighbors.
 *
 * Over the velocity genes, `cos` is the correlation of a cell's velocity
 * with the way to a neighbor, both of their moments (`velocity-moments.js`).
 * A neighbor's chance is `e^{scale·cos}` over the sum of its cell's, with
 * `scale` one over the median size of every correlation of the graph; a
 * neighbor at the same place takes none, and a cell of no velocity goes to
 * each alike. A share `alike` of the chances is the graph's instead: each
 * weight over both cells' sums, then over its cell's, so a crowded part of
 * the data draws no more than a sparse one.
 *
 * Inputs: the graph in the walked order (`rowStart`, `column`, `strength`:
 * `ordered-graph.js`, its weights), both layers' rows (`layer-rows.js`),
 * `gamma` (f64) and `velocityGenes` (u8), one a gene. Param: `alike`.
 * Output: `weight` (f32, an edge; 0 past the graph's). Summary: `genes`,
 * `scale` (0 where no velocity points along an edge), `still` (the cells
 * whose velocity points along none).
 *
 * @module numerics/programs/velocity-walk
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { exp } from '../det-math.js';
import { medianInPlace } from '../order-stats.js';
import { AGAIN, defineProgram } from '../program.js';
import {
  CELLS_A_STEP, MOMENT_SCRATCH, PLACES, aimOf, cellFirst, momentBuffers, momentsShapeOf, pointer, startMoments, strideOf, velocityRow, wayRow,
} from './velocity-moments.js';
import { exampleLayers, layerBuffers, layerShapeOf } from './velocity-ratios.js';

/** Ranges of cells the walk is made by, a unit each, and the fewest cells of one: where the edges of each begin is a call's arguments. */
const RANGES = 64;
const CELLS_LEAST = 256;

/** A phase over the ranges that writes their edges of `name`: `a[first + u]` is where range `u`'s begin. */
const writesEdges = (name, first) => (S, a, u, P, into) => into.write(name, a[first + u], a[first + u + 1]);

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'velocity-walk': ${words}`);
}

/** The correlations of cell `cell`'s velocity with the way to each neighbor, into `lean` at its edges. */
function leanCell(c, m, cell) {
  const { v, at } = c;
  const { rowStart, column, own, ways, lean } = v;
  const aimed = aimOf(c, m, velocityRow(c, m, cell));
  const mine = wayRow(c, m, cell) * strideOf(m);
  for (let t = 0; t < m; t++) own[t] = ways[mine + t];
  for (let e = rowStart[cell]; e < rowStart[cell + 1]; e++) {
    lean[e] = aimed ? c.x.velocity_cosine(pointer(at.ways, wayRow(c, m, column[e]) * strideOf(m)), at.own, at.aim, m, 0) : 0;
  }
}

/** The chances of cell `cell`'s neighbors into `weight`; whether its velocity leans along an edge. */
function chancesOf({ params, v }, scale, cell) {
  const { rowStart, column, strength, lean, sum, weight } = v;
  const from = rowStart[cell];
  const end = rowStart[cell + 1];
  let most = -Infinity;
  let shares = 0;
  for (let e = from; e < end; e++) {
    if (lean[e] !== 0 && lean[e] > most) most = lean[e];
    shares += strength[e] / sum[column[e]];
  }
  let all = 0;
  for (let e = from; e < end; e++) if (lean[e] !== 0) all += exp(scale * (lean[e] - most));
  for (let e = from; e < end; e++) {
    const along = all > 0 ? (lean[e] === 0 ? 0 : exp(scale * (lean[e] - most)) / all) : 1 / (end - from);
    weight[e] = (1 - params.alike) * along + params.alike * (strength[e] / sum[column[e]] / shares);
  }
  return all > 0;
}

export const VELOCITY_WALK = defineProgram({
  id: 'velocity-walk',
  wasm: true,

  shape({ alike }, lengths) {
    if (!(alike >= 0 && alike <= 1)) refuse('velocity-walk-share', `alike is a share, 0 to 1, not ${String(alike)}.`);
    if (!(lengths.rowStart >= 1) || lengths.strength !== lengths.column) refuse('velocity-walk-graph', `the graph in its order has ${formatCountOf(lengths.rowStart ?? 0, 'row start')} and ${lengths.strength} weights for ${formatCountOf(lengths.column, 'edge')}.`);
    if (lengths.gamma !== lengths.velocityGenes) refuse('velocity-walk-genes', `gamma and velocityGenes hold one a gene, not ${lengths.gamma} and ${lengths.velocityGenes}.`);
    const n = lengths.rowStart - 1;
    const cellsAUnit = Math.max(CELLS_LEAST, Math.ceil(n / RANGES));
    // `root`: the velocity as it is, no square root taken (`aimOf`).
    return { n, root: 0, genes: lengths.gamma, edges: lengths.column, ...layerShapeOf('velocity-walk', lengths, n), ...momentsShapeOf(n, lengths.gamma), cellsAUnit };
  },

  buffers: S => ({
    rowStart: { type: 'i32', length: S.n + 1, role: 'input' },
    column: { type: 'i32', length: S.edges, role: 'input' },
    strength: { type: 'f32', length: S.edges, role: 'input' },
    ...layerBuffers(S),
    gamma: { type: 'f64', length: S.genes, role: 'input' },
    velocityGenes: { type: 'u8', length: S.genes, role: 'input' },
    ...momentBuffers(S),
    // How the velocity leans along each edge, and the sum of each cell's weights.
    lean: { type: 'f32', length: S.edges, role: 'state' },
    sum: { type: 'f64', length: S.n, role: 'state' },
    picked: { type: 'f32', length: S.edges, role: 'scratch' },
    weight: { type: 'f32', length: S.edges, role: 'output' },
  }),

  phases: {
    places: PLACES,
    // The edges of each range.
    counts: {
      units: () => RANGES,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 1,
      merged: RANGES,
      merge(parts, units, out) {
        for (let u = 0; u < units; u++) out[u] = parts[u];
      },
      run(c, u) {
        c.part[0] = c.v.rowStart[cellFirst(c.S, u + 1)] - c.v.rowStart[cellFirst(c.S, u)];
      },
    },
    // How each cell's velocity leans along its edges, over a[0] velocity genes; a[1 + u]: where range u's edges begin.
    lean: {
      units: () => RANGES,
      scratch: MOMENT_SCRATCH,
      sends: (S, b) => b.lean,
      writes: writesEdges('lean', 1),
      run(c, u, a) {
        if (c.step === 0) startMoments(c.v);
        const last = cellFirst(c.S, u + 1);
        const from = cellFirst(c.S, u) + c.step * CELLS_A_STEP;
        for (let cell = from; cell < last && cell < from + CELLS_A_STEP; cell++) leanCell(c, a[0] | 0, cell);
        return from + CELLS_A_STEP < last ? AGAIN : undefined;
      },
    },
    // The median size of what leans at all, and how many edges do.
    middle: {
      units: () => 1,
      scratch: ['picked'],
      sends: () => 0,
      writes: () => {},
      partial: 2,
      run(c) {
        const { rowStart, lean, picked } = c.v;
        let count = 0;
        for (let e = 0; e < rowStart[c.S.n]; e++) if (lean[e] !== 0) picked[count++] = Math.abs(lean[e]);
        c.part[0] = count === 0 ? 0 : medianInPlace(picked, count);
        c.part[1] = count;
      },
    },
    // The sum of each cell's weights.
    sums: {
      units: () => RANGES,
      scratch: [],
      sends: (S, b) => b.sum,
      writes: (S, a, u, P, into) => into.write('sum', cellFirst(S, u), cellFirst(S, u + 1)),
      run(c, u) {
        const { rowStart, strength, sum } = c.v;
        for (let p = cellFirst(c.S, u); p < cellFirst(c.S, u + 1); p++) for (let e = rowStart[p]; e < rowStart[p + 1]; e++) sum[p] += strength[e];
      },
    },
    // The chances, with a[0] the scale; a[1 + u]: where range u's edges begin. Answers the cells whose velocity leans nowhere.
    chances: {
      units: () => RANGES,
      scratch: [],
      sends: (S, b) => b.weight,
      writes: writesEdges('weight', 1),
      partial: 1,
      run(c, u, a) {
        for (let p = cellFirst(c.S, u); p < cellFirst(c.S, u + 1); p++) if (!chancesOf(c, a[0], p)) c.part[0]++;
      },
    },
  },

  *plan() {
    const [genes] = yield ['places'];
    const counts = yield ['counts'];
    const bounds = [0];
    for (let u = 0; u < RANGES; u++) bounds.push(bounds[u] + counts[u]);
    yield ['lean', genes, ...bounds];
    const [middle] = yield ['middle'];
    const scale = middle > 0 ? 1 / middle : 0;
    yield ['sums'];
    const [still] = yield ['chances', scale, ...bounds];
    return { lengths: { weight: bounds[RANGES] }, summary: { genes, scale, still } };
  },

  // The correlations' values: every gene, for each edge.
  work: S => [
    { phase: 'places', count: S.genes, calls: 1 },
    { phase: 'counts', count: RANGES, calls: 1 },
    { phase: 'lean', count: S.edges * S.genes, calls: 1, atMost: true },
    { phase: 'middle', count: S.edges, calls: 1 },
    { phase: 'sums', count: S.edges, calls: 1 },
    { phase: 'chances', count: S.edges, calls: 1 },
  ],

  rates: {
    shared: { places: 140, counts: 20, lean: 4, middle: 16, sums: 4, chances: 110 },
    handed: { places: 140, counts: 20, lean: 4, middle: 16, sums: 4, chances: 110 },
  },

  examples: [
    { name: 'a share of the graph, a cell of no neighbor', params: { alike: 0.2 }, inputs: rng => exampleVelocities(rng, { n: 150, genes: 21, alone: 2 }) },
    { name: 'the velocity alone, more cells than a unit holds', params: { alike: 0 }, inputs: rng => exampleVelocities(rng, { n: 300, genes: 9 }) },
    { name: 'no velocity gene', params: { alike: 0.2 }, inputs: rng => ({ ...exampleVelocities(rng, { n: 70, genes: 9 }), velocityGenes: new Uint8Array(9) }) },
  ],
});

/** An example's graph with its weights, its layers and its ratios. */
function exampleVelocities(rng, { n, genes, alone = 0 }) {
  const layers = exampleLayers(rng, { n, genes, alone });
  return {
    ...layers, strength: Float32Array.from(layers.column, () => 0.05 + rng.unit()),
    gamma: Float64Array.from({ length: genes }, (_, gene) => 0.2 + 0.05 * (gene % 7)), velocityGenes: Uint8Array.from({ length: genes }, (_, gene) => (gene % 5 === 3 ? 0 : 1)),
  };
}

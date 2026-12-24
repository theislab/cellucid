/**
 * @fileoverview Where each cell's velocity points among the cells about it,
 * drawn on an embedding (La Manno et al. 2018; scVelo's `tl.velocity_graph`,
 * `tl.velocity_embedding` and `tl.velocity_confidence`).
 *
 * Over the velocity genes, a cell's velocity is `v = Mu − γ·Ms`, of its
 * moments (`velocity-ratios.js`). The cells about it are its neighbors and
 * theirs. For each, `cos` is the cosine of the velocity and the way there
 * (`Ms_j − Ms_i`), both less their means; the stochastic model takes the
 * signed square root of both first.
 *
 * - **Arrow.** Each cell about it pulls by `±(e^{scale·|cos|} − 1)`, over
 *   the sum of the sizes. The arrow is the sum of the pulls along the unit
 *   steps to them on the embedding, less what equal pulls would give. A
 *   cell's own share of that sum is `e^{scale·max(0, q − best)} − 1`, of its
 *   largest cosine and the 98th percentile `q` of every cell's: a cell
 *   whose velocity leads nowhere has a short arrow.
 * - **Confidence.** The mean correlation of its velocity with its
 *   neighbors', at least 0; NaN for a cell of no velocity.
 * - **Length.** The size of its velocity less its mean.
 *
 * The moments are made as a unit first needs them (`velocity-moments.js`).
 *
 * Inputs: the graph in the walked order (`rowStart`, `column`: whose means
 * the moments are), the neighbors in that order (`nearStart`,
 * `nearColumn`: the graph of distances, else the graph again), both layers'
 * rows (`layer-rows.js`), `gamma` (f64) and `velocityGenes` (u8), one a
 * gene, `perm` (the order), `embedding` (f32, `dims` a cell at scope rows)
 * and `embedding2` (`dims2` a cell: a second layout the arrows are drawn on
 * too, from the same cosines; none with 0). Params: `dims`, `dims2`, `root`
 * (1 for the square roots), `scale`. Outputs at scope rows: `arrows`,
 * `arrows2` (f32, a row as wide as its layout; NaN where a cell has no
 * position there), `confidence`, `length` (f32). Summary: `genes`, `median`
 * (of the confidence), `reach` (`q`), `still` (the cells whose velocity
 * points to none of the cells about them).
 *
 * @module numerics/programs/velocity-arrows
 */

import { formatCountOf } from '../../utils/format-units.js';
import { ContractError } from '../../utils/errors.js';
import { expm1 } from '../det-math.js';
import { medianInPlace, quantileInPlace } from '../order-stats.js';
import { AGAIN, defineProgram } from '../program.js';
import { exampleLayout } from './embedding-order.js';
import {
  CELLS_A_STEP, MOMENT_SCRATCH, PLACES, aimOf, cellFirst, momentBuffers, momentsShapeOf, pointer, startMoments, strideOf, velocityRow, wayRow,
} from './velocity-moments.js';
import { exampleLayers, layerBuffers, layerShapeOf } from './velocity-ratios.js';

/** The quantile of the cells' largest cosines a cell's own share is measured from. */
const REACH = 0.98;

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'velocity-arrows': ${words}`);
}

/** The cells about `cell` into `about`, each once: its neighbors, then theirs. Answers how many. */
function cellsAbout({ nearStart, nearColumn, seen, about }, cell) {
  let count = 0;
  seen[cell] = cell;
  for (let e = nearStart[cell], end = nearStart[cell + 1]; e < end; e++) {
    const near = nearColumn[e];
    if (seen[near] === cell) continue;
    seen[near] = cell;
    about[count++] = near;
  }
  const near = count;
  for (let k = 0; k < near; k++) {
    for (let e = nearStart[about[k]], end = nearStart[about[k] + 1]; e < end; e++) {
      const next = nearColumn[e];
      if (seen[next] === cell) continue;
      seen[next] = cell;
      about[count++] = next;
    }
  }
  return count;
}

/** The values a layout's sums take in `step`: the pulls along each axis, the unit steps along each, their sizes, their sum and their count. */
const sumsOf = dims => 2 * dims + 3;

/** Cell `there`'s pull of `signed` on cell `here` of a layout, added to the layout's sums from place `at` of `step`; none where either has no position. */
function addPull(step, at, layout, dims, here, there, signed) {
  let far = 0;
  for (let d = 0; d < dims; d++) far += (layout[there * dims + d] - layout[here * dims + d]) * (layout[there * dims + d] - layout[here * dims + d]);
  if (far - far !== 0) return;
  step[at + 2 * dims] += Math.abs(signed);
  step[at + 2 * dims + 1] += signed;
  step[at + 2 * dims + 2]++;
  if (far === 0) return;
  const by = 1 / Math.sqrt(far);
  for (let d = 0; d < dims; d++) {
    const unit = (layout[there * dims + d] - layout[here * dims + d]) * by;
    step[at + d] += signed * unit;
    step[at + dims + d] += unit;
  }
}

/** A layout's arrow before its cell's own share, of its sums from place `at` of `step`: the pulls less what equal ones give. */
function endPull(step, at, dims, pull, into) {
  const count = step[at + 2 * dims + 2];
  for (let d = 0; d < dims; d++) pull[into + d] = count === 0 ? 0 : step[at + d] - (step[at + 2 * dims + 1] / count) * step[at + dims + d];
  return step[at + 2 * dims];
}

/** Cell `cell`: its pulls summed (`pull`, `size`, `best`), its confidence and its length. */
function walkCell(c, m, cell) {
  const { S, v, at } = c;
  const { n, dims, dims2, root } = S;
  const { perm, embedding, embedding2, nearStart, nearColumn, about, own, ways, step, pull, size, best, sure, long } = v;
  const { scale } = c.params;
  const place = velocityRow(c, m, cell);
  long[cell] = v.rowSize[place];
  let agree = 0;
  let near = 0;
  if (v.rowSize[place] > 0) {
    // Its own velocity stays: a neighbor's takes the place of the row longest kept, and at least two are.
    for (let e = nearStart[cell], end = nearStart[cell + 1]; e < end; e++) {
      if (nearColumn[e] === cell) continue;
      const mine = velocityRow(c, m, cell);
      const other = velocityRow(c, m, nearColumn[e]);
      near++;
      if (v.rowSize[other] > 0) agree += c.x.velocity_dot(pointer(at.velocities, mine * strideOf(m)), pointer(at.velocities, other * strideOf(m)), m) / (v.rowSize[mine] * v.rowSize[other]);
    }
  }
  sure[cell] = near === 0 ? NaN : agree > 0 ? agree / near : 0;
  const aimed = aimOf(c, m, velocityRow(c, m, cell));
  const mine = wayRow(c, m, cell) * strideOf(m);
  for (let t = 0; t < m; t++) own[t] = ways[mine + t];
  const here = perm[cell];
  const second = sumsOf(dims);
  let most = 0;
  step.fill(0);
  for (let k = 0, all = aimed ? cellsAbout(v, cell) : 0; k < all; k++) {
    const other = about[k];
    const cosine = c.x.velocity_cosine(pointer(at.ways, wayRow(c, m, other) * strideOf(m)), at.own, at.aim, m, root);
    if (cosine === 0) continue;
    if (cosine > most) most = cosine;
    const force = expm1(scale * Math.abs(cosine));
    const signed = cosine < 0 ? -force : force;
    addPull(step, 0, embedding, dims, here, perm[other], signed);
    if (dims2 > 0) addPull(step, second, embedding2, dims2, here, perm[other], signed);
  }
  size[cell] = endPull(step, 0, dims, pull, cell * dims);
  if (dims2 > 0) size[n + cell] = endPull(step, second, dims2, pull, n * dims + cell * dims2);
  best[cell] = most;
}

/** Cell `cell`'s arrow on a layout, of the pull from place `at` over all its sizes; NaN where it has no position there. */
function placeArrow(arrows, layout, dims, cell, pull, at, all) {
  for (let d = 0; d < dims; d++) {
    const x = layout[cell * dims + d];
    arrows[cell * dims + d] = x - x !== 0 ? NaN : all > 0 ? pull[at + d] / all : 0;
  }
}

export const VELOCITY_ARROWS = defineProgram({
  id: 'velocity-arrows',
  wasm: true,

  shape({ dims, dims2, root, scale }, lengths) {
    if (dims !== 1 && dims !== 2 && dims !== 3) refuse('velocity-arrows-dims', `dims is the values of a position, 1 to 3, not ${String(dims)}.`);
    if (dims2 !== 0 && dims2 !== 1 && dims2 !== 2 && dims2 !== 3) refuse('velocity-arrows-second-dims', `dims2 is the values of a position of the second layout, 1 to 3, or 0 for none, not ${String(dims2)}.`);
    if (root !== 0 && root !== 1) refuse('velocity-arrows-root', `root is 1 where the square roots are taken, else 0, not ${String(root)}.`);
    if (!(scale > 0 && scale < 100)) refuse('velocity-arrows-scale', `scale is a number above 0 and under 100, not ${String(scale)}.`);
    if (!(lengths.rowStart >= 1) || lengths.nearStart !== lengths.rowStart) refuse('velocity-arrows-graph', `the graph and the neighbors are of the same cells: ${formatCountOf(lengths.rowStart ?? 0, 'row start')} and ${lengths.nearStart}.`);
    const n = lengths.rowStart - 1;
    if (lengths.perm !== n || lengths.embedding !== n * dims || lengths.embedding2 !== n * dims2) {
      refuse('velocity-arrows-cells', `perm holds one a cell (${n}), embedding ${dims} and embedding2 ${dims2}, not ${lengths.perm}, ${lengths.embedding} and ${lengths.embedding2}.`);
    }
    if (lengths.gamma !== lengths.velocityGenes) refuse('velocity-arrows-genes', `gamma and velocityGenes hold one a gene, not ${lengths.gamma} and ${lengths.velocityGenes}.`);
    const genes = lengths.gamma;
    return {
      n, dims, dims2, root, genes, edges: lengths.column, near: lengths.nearColumn, ...layerShapeOf('velocity-arrows', lengths, n), ...momentsShapeOf(n, genes),
    };
  },

  buffers: S => ({
    rowStart: { type: 'i32', length: S.n + 1, role: 'input' },
    column: { type: 'i32', length: S.edges, role: 'input' },
    nearStart: { type: 'i32', length: S.n + 1, role: 'input' },
    nearColumn: { type: 'i32', length: S.near, role: 'input' },
    ...layerBuffers(S),
    gamma: { type: 'f64', length: S.genes, role: 'input' },
    velocityGenes: { type: 'u8', length: S.genes, role: 'input' },
    perm: { type: 'i32', length: S.n, role: 'input' },
    embedding: { type: 'f32', length: S.n * S.dims, role: 'input', row: S.dims },
    embedding2: { type: 'f32', length: S.n * S.dims2, role: 'input', row: Math.max(1, S.dims2) },
    ...momentBuffers(S),
    // By place: the arrow before its cell's own share and the sum of the pulls' sizes, the first layout's then the
    // second's; the largest cosine; the confidence, the length.
    pull: { type: 'f64', length: S.n * (S.dims + S.dims2), role: 'state' },
    size: { type: 'f64', length: S.dims2 > 0 ? 2 * S.n : S.n, role: 'state' },
    best: { type: 'f64', length: S.n, role: 'state' },
    sure: { type: 'f32', length: S.n, role: 'state' },
    long: { type: 'f32', length: S.n, role: 'state' },
    // The cells about the cell in hand, and its sums.
    seen: { type: 'i32', length: S.n, role: 'scratch' },
    about: { type: 'i32', length: S.n, role: 'scratch' },
    step: { type: 'f64', length: sumsOf(S.dims) + (S.dims2 > 0 ? sumsOf(S.dims2) : 0), role: 'scratch' },
    picked: { type: 'f64', length: S.n, role: 'scratch' },
    arrows: { type: 'f32', length: S.n * S.dims, role: 'output', row: S.dims },
    arrows2: { type: 'f32', length: S.n * S.dims2, role: 'output', row: Math.max(1, S.dims2) },
    confidence: { type: 'f32', length: S.n, role: 'output' },
    length: { type: 'f32', length: S.n, role: 'output' },
  }),

  phases: {
    places: PLACES,
    // A run of cells in the order, over a[0] velocity genes.
    cells: {
      units: S => S.cellUnits,
      scratch: [...MOMENT_SCRATCH, 'seen', 'about', 'step'],
      sends: (S, b) => b.pull + b.size + b.best + b.sure + b.long,
      writes(S, a, u, P, into) {
        into.write('pull', cellFirst(S, u) * S.dims, cellFirst(S, u + 1) * S.dims);
        into.write('size', cellFirst(S, u), cellFirst(S, u + 1));
        if (S.dims2 > 0) {
          into.write('pull', S.n * S.dims + cellFirst(S, u) * S.dims2, S.n * S.dims + cellFirst(S, u + 1) * S.dims2);
          into.write('size', S.n + cellFirst(S, u), S.n + cellFirst(S, u + 1));
        }
        into.write('best', cellFirst(S, u), cellFirst(S, u + 1));
        into.write('sure', cellFirst(S, u), cellFirst(S, u + 1));
        into.write('long', cellFirst(S, u), cellFirst(S, u + 1));
      },
      run(c, u, a) {
        const { S, v, step } = c;
        if (step === 0) {
          startMoments(v);
          v.seen.fill(-1);
        }
        const last = cellFirst(S, u + 1);
        const from = cellFirst(S, u) + step * CELLS_A_STEP;
        for (let cell = from; cell < last && cell < from + CELLS_A_STEP; cell++) walkCell(c, a[0] | 0, cell);
        return from + CELLS_A_STEP < last ? AGAIN : undefined;
      },
    },
    // Each cell's own share, and what it gives at scope rows.
    finish: {
      units: () => 1,
      scratch: ['picked'],
      sends: () => 0,
      writes: 'scattered',
      partial: 3,
      run(c) {
        const { n, dims, dims2 } = c.S;
        const { scale } = c.params;
        const { perm, embedding, embedding2, pull, size, best, sure, long, picked, arrows, arrows2, confidence, length } = c.v;
        picked.set(best);
        const reach = n === 0 ? 0 : quantileInPlace(picked, n, REACH);
        let known = 0;
        let still = 0;
        for (let p = 0; p < n; p++) {
          const cell = perm[p];
          const stay = reach > best[p] ? expm1(scale * (reach - best[p] < 1 ? reach - best[p] : 1)) : 0;
          placeArrow(arrows, embedding, dims, cell, pull, p * dims, size[p] + stay);
          if (dims2 > 0) placeArrow(arrows2, embedding2, dims2, cell, pull, n * dims + p * dims2, size[n + p] + stay);
          if (!(best[p] > 0)) still++;
          confidence[cell] = sure[p];
          length[cell] = long[p];
          if (sure[p] === sure[p]) picked[known++] = sure[p];
        }
        c.part[0] = reach;
        c.part[1] = known === 0 ? 0 : medianInPlace(picked, known);
        c.part[2] = still;
      },
    },
  },

  *plan() {
    const [genes] = yield ['places'];
    yield ['cells', genes];
    const [reach, median, still] = yield ['finish'];
    return { summary: { genes, reach, median, still } };
  },

  // The cosines' values: every gene, for each cell, its neighbors and theirs (at most the square of a cell's neighbors).
  work: S => [
    { phase: 'places', count: S.genes, calls: 1 },
    { phase: 'cells', count: S.n * S.genes * Math.min(S.n, (S.near / Math.max(1, S.n)) ** 2), calls: 1, atMost: true },
    { phase: 'finish', count: S.n, calls: 1 },
  ],

  rates: {
    shared: { places: 20, cells: 1.1, finish: 150 },
    handed: { places: 20, cells: 1.1, finish: 150 },
  },

  examples: [
    { name: 'square roots taken on a layout, a cell of no position, one of no neighbor', params: { dims: 2, dims2: 0, root: 1, scale: 10 }, inputs: rng => exampleArrows(rng, { n: 150, genes: 21, dims: 2, none: [5], alone: 2 }) },
    { name: 'two layouts, of three dimensions and of two, no square root', params: { dims: 3, dims2: 2, root: 0, scale: 10 }, inputs: rng => exampleArrows(rng, { n: 70, genes: 9, dims: 3, dims2: 2, none: [8] }) },
    { name: 'no velocity gene', params: { dims: 2, dims2: 0, root: 1, scale: 10 }, inputs: rng => ({ ...exampleArrows(rng, { n: 70, genes: 9, dims: 2 }), velocityGenes: new Uint8Array(9) }) },
  ],
});

/** An example's layers, ratios and layout. */
function exampleArrows(rng, { n, genes, dims, dims2 = 0, none = [], alone = 0 }) {
  const layers = exampleLayers(rng, { n, genes, alone });
  return {
    ...layers, nearStart: layers.rowStart, nearColumn: layers.column,
    gamma: Float64Array.from({ length: genes }, (_, gene) => 0.2 + 0.05 * (gene % 7)), velocityGenes: Uint8Array.from({ length: genes }, (_, gene) => (gene % 5 === 3 ? 0 : 1)),
    perm: Int32Array.from({ length: n }, (_, p) => p), embedding: exampleLayout(rng, n, dims, none),
    embedding2: dims2 === 0 ? new Float32Array(0) : exampleLayout(rng, n, dims2),
  };
}

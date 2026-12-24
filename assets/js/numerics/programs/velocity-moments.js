/**
 * @fileoverview The dense moments of a cell over the velocity genes, made as
 * a program first needs them: what a program takes that reads a cell's
 * velocity and the ways to the cells about it (`velocity-arrows.js`).
 *
 * The dense moments of every cell are far more than the layers they come
 * from, so they are made and not kept. The cells are walked in an order that
 * keeps the cells about them near (`embedding-order.js`), a run of them a
 * unit (`cellFirst`), and a unit makes a cell's moments when it first needs
 * them and keeps the last ones made: how many is a fixed room, and no number
 * follows it. A row holds the spliced moments (`wayRow`: a way is the
 * difference of two) or the velocity less its mean (`velocityRow`), `m`
 * genes each, for the velocity genes in their order (`PLACES`).
 *
 * A program takes `momentsShapeOf` into its shape, `momentBuffers` into its
 * buffers, and in the phase that walks the cells names `MOMENT_SCRATCH` and
 * calls `startMoments` as a unit starts. `layer-rows.js`'s outputs, the
 * ordered graph's `rowStart` and `column`, `gamma` and `velocityGenes` are
 * its inputs under those names.
 *
 * @module numerics/programs/velocity-moments
 */

import { geneTypeOf } from './layer-rows.js';

/** Cells of a unit: enough that the cells about them are shared, and enough units that a gang's workers end together. */
const CELLS_LEAST = 256;
const CELLS_MOST = 4096;
const UNITS = 24;

/** Cells a step of a unit takes. */
export const CELLS_A_STEP = 16;

/** The room a worker keeps moments in: the spliced ones, for the ways, and the velocities, for the confidence. */
const WAYS_ROOM = 2 ** 25;
const VELOCITIES_ROOM = 2 ** 24;

/** Values a row of moments takes: a place for what no velocity gene holds beside `m` genes, a whole number of fours. */
export const strideOf = m => (m + 4) & ~3;

/** The first cell of unit `u`, in the walked order. */
export const cellFirst = (S, u) => Math.min(S.n, u * S.cellsAUnit);

/** The rows kept in a room of `values` values of `m` genes each. */
const rowsIn = (S, values, m) => Math.min(S.n, Math.floor(values / strideOf(m)));

/** Whether the layers' genes are in four bytes each (1) or in two (0), as the kernel is told. */
const wideOf = S => (geneTypeOf(S.genes) === 'i32' ? 1 : 0);

/** Where the next row goes: the place after the last one's, whose cell loses it. */
function placeRow(slot, holds, turn, at, rows, cell) {
  const place = turn[at];
  turn[at] = place + 1 === rows ? 0 : place + 1;
  if (holds[place] >= 0) slot[holds[place]] = -1;
  holds[place] = cell;
  slot[cell] = place;
  return place;
}

/** The place of cell `cell`'s spliced moments among those kept, made now where they are not. */
export function wayRow(c, m, cell) {
  const { waySlot, wayHolds, turn } = c.v;
  if (waySlot[cell] >= 0) return waySlot[cell];
  const place = placeRow(waySlot, wayHolds, turn, 0, rowsIn(c.S, c.S.waysRoom, m), cell);
  const { at } = c;
  c.x.velocity_moments(at.sFrom, at.sCount, at.sGene, wideOf(c.S), at.sValue, at.placeOf, at.rowStart, at.column, cell, m + 1, pointer(at.ways, place * strideOf(m)));
  return place;
}

/** The byte `values` float32 values past pointer `at`, a number or a BigInt as it is. */
export const pointer = (at, values) => (typeof at === 'bigint' ? at + BigInt(values * 4) : at + values * 4);

/** The place of cell `cell`'s velocity (less its mean) among those kept, made now where it is not, with its mean and size. */
export function velocityRow(c, m, cell) {
  const { velocitySlot, velocityHolds, turn, ways, velocities, ratioOf, rowMean, rowSize } = c.v;
  if (velocitySlot[cell] >= 0) return velocitySlot[cell];
  const way = wayRow(c, m, cell) * strideOf(m);
  const place = placeRow(velocitySlot, velocityHolds, turn, 1, rowsIn(c.S, c.S.velocitiesRoom, m), cell);
  const row = place * strideOf(m);
  const { at } = c;
  c.x.velocity_moments(at.uFrom, at.uCount, at.uGene, wideOf(c.S), at.uValue, at.placeOf, at.rowStart, at.column, cell, m + 1, pointer(at.velocities, row));
  let sum = 0;
  for (let t = 0; t < m; t++) {
    velocities[row + t] -= ratioOf[t] * ways[way + t];
    sum += velocities[row + t];
  }
  const mean = sum / m;
  let squares = 0;
  for (let t = 0; t < m; t++) {
    velocities[row + t] -= mean;
    squares += velocities[row + t] * velocities[row + t];
  }
  rowMean[place] = mean;
  rowSize[place] = Math.sqrt(squares);
  return place;
}

/** The velocity at `row` as the cosines read it: its signed square root where the model takes one, less its mean, of length 1. */
export function aimOf(c, m, place) {
  const { velocities, rowMean, aim } = c.v;
  const row = place * strideOf(m);
  let sum = 0;
  for (let t = 0; t < m; t++) {
    const value = velocities[row + t] + rowMean[place];
    aim[t] = c.S.root === 1 ? (value < 0 ? -Math.sqrt(-value) : Math.sqrt(value)) : value;
    sum += aim[t];
  }
  const mean = sum / m;
  let squares = 0;
  for (let t = 0; t < m; t++) squares += (aim[t] - mean) * (aim[t] - mean);
  const size = Math.sqrt(squares);
  for (let t = 0; t < m; t++) aim[t] = size > 0 ? (aim[t] - mean) / size : 0;
  return size > 0;
}

/** What a run's shape takes for the moments of `n` cells over at most `genes` genes: a row's values, the rooms, the units. */
export function momentsShapeOf(n, genes) {
  const stride = strideOf(genes);
  // At least two velocities at once, a cell's and a neighbor's.
  const roomFor = room => Math.min(Math.max(2, n), Math.max(2, Math.floor(room / stride))) * stride;
  const cellsAUnit = Math.min(CELLS_MOST, Math.max(CELLS_LEAST, Math.ceil(n / UNITS)));
  return { stride, waysRoom: roomFor(WAYS_ROOM), velocitiesRoom: roomFor(VELOCITIES_ROOM), cellsAUnit, cellUnits: Math.ceil(n / cellsAUnit) };
}

/** The buffers of the moments. */
export const momentBuffers = S => ({
  // Each gene's place among the velocity genes (after them, where it is none), and each of those' ratio.
  placeOf: { type: 'i32', length: S.genes, role: 'state' },
  ratioOf: { type: 'f64', length: S.genes, role: 'state' },
  // The rows of moments a unit keeps, by the cell each holds and each cell's row, and where the next goes.
  ways: { type: 'f32', length: S.waysRoom, role: 'scratch' },
  velocities: { type: 'f32', length: S.velocitiesRoom, role: 'scratch' },
  wayHolds: { type: 'i32', length: Math.max(2, S.n), role: 'scratch' },
  velocityHolds: { type: 'i32', length: Math.max(2, S.n), role: 'scratch' },
  waySlot: { type: 'i32', length: S.n, role: 'scratch' },
  velocitySlot: { type: 'i32', length: S.n, role: 'scratch' },
  rowMean: { type: 'f64', length: Math.max(2, S.n), role: 'scratch' },
  rowSize: { type: 'f64', length: Math.max(2, S.n), role: 'scratch' },
  turn: { type: 'i32', length: 2, role: 'scratch' },
  // The cell in hand: its spliced moments, and its velocity as the cosines read it.
  own: { type: 'f32', length: S.stride, role: 'scratch' },
  aim: { type: 'f32', length: S.stride, role: 'scratch' },
});

/** The scratch of a phase that walks the cells. */
export const MOMENT_SCRATCH = Object.freeze(['ways', 'velocities', 'wayHolds', 'velocityHolds', 'waySlot', 'velocitySlot', 'rowMean', 'rowSize', 'turn', 'own', 'aim']);

/** No row is kept: a unit starts. */
export function startMoments({ wayHolds, velocityHolds, waySlot, velocitySlot, turn }) {
  wayHolds.fill(-1);
  velocityHolds.fill(-1);
  waySlot.fill(-1);
  velocitySlot.fill(-1);
  turn.fill(0);
}

/** The phase that gives each gene its place among the velocity genes; it answers how many there are. */
export const PLACES = Object.freeze({
  units: () => 1,
  scratch: [],
  sends: (S, b) => b.placeOf + b.ratioOf,
  partial: 1,
  writes(S, a, u, P, into) {
    into.write('placeOf', 0, S.genes);
    into.write('ratioOf', 0, S.genes);
  },
  run(c) {
    const { gamma, velocityGenes, placeOf, ratioOf } = c.v;
    let m = 0;
    for (let g = 0; g < c.S.genes; g++) if (velocityGenes[g] === 1) m++;
    for (let g = 0, at = 0; g < c.S.genes; g++) {
      placeOf[g] = velocityGenes[g] === 1 ? at : m;
      if (velocityGenes[g] === 1) ratioOf[at++] = gamma[g];
    }
    c.part[0] = m;
  },
});

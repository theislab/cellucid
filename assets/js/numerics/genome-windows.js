/**
 * @fileoverview Expression along the genome in overlapping windows of genes
 * (Patel et al. 2014 and Tirosh et al. 2016, as inferCNV and infercnvpy
 * compute it; infercnvpy is BSD-3, and no code of it is used): how far a
 * cell's expression of a stretch of neighbouring genes lies above or below
 * that of normal cells, which over tens of genes is the number of copies of
 * the stretch and not the programme of any one gene.
 *
 * - **A gene's change** in a cell is how far its value lies outside what
 *   the normal types express on average, from the least of their means to
 *   the greatest, cut at the strongest change allowed (`changeOf`).
 * - **A window** is `window` genes of one chromosome in the order of their
 *   starts, one every `step` genes, whole ones only; its value is the mean of
 *   their changes by weights that rise by one from each end to the middle.
 *   A chromosome of `window` genes or fewer is one window, its genes alike
 *   (`windowsAlong`, `weightAt`).
 * - **A cell's** values are taken from their median over all windows
 *   (`centreRow`).
 * - **The quiet band**: a value nearer to the normal cells' mean than a
 *   number of their standard deviations is noise, and 0 (`quieten`).
 *
 * The functions a program's unit calls make nothing.
 *
 * Also the sums over the cells that no order changes (`sumGrid`, `onGrid`):
 * the cells are taken in as many parts as the memory holds, so a sum of
 * rounded numbers would follow the memory of the machine.
 *
 * @module numerics/genome-windows
 */

import { medianInPlace } from './order-stats.js';

/** Sums of whole numbers up to here are exact in a float64: 2^53. */
const EXACT_BITS = 53;

/**
 * How many windows a chromosome of `genes` genes has.
 *
 * @param {number} genes
 * @param {number} window
 * @param {number} step
 * @returns {number}
 */
export function windowsAlong(genes, window, step) {
  if (genes === 0) return 0;
  return genes <= window ? 1 : Math.floor((genes - window) / step) + 1;
}

/** The weight of the gene at `place` of a window of `window` genes: it rises by one from each end to the middle. */
export const weightAt = (place, window) => Math.min(place + 1, window - place);

/**
 * How far `value` lies outside `[lo, hi]`, at most `most` either way: in
 * float32, as the values and the means are.
 *
 * @param {number} value
 * @param {number} lo
 * @param {number} hi
 * @param {number} most
 * @returns {number}
 */
export function changeOf(value, lo, hi, most) {
  const change = value > hi ? Math.fround(value - hi) : value < lo ? Math.fround(value - lo) : 0;
  return change > most ? Math.fround(most) : change < -most ? -Math.fround(most) : change;
}

/**
 * A cell's window sums into its values, in place: each with what the genes
 * of no value add (`base`) over the window's weights (`total`), less the
 * cell's median, float32.
 *
 * @param {Float32Array} sums - The cell's `windows` sums, from `at`
 * @param {number} at
 * @param {number} windows
 * @param {ArrayLike<number>} base
 * @param {ArrayLike<number>} total
 * @param {Float64Array} own - Scratch, `2 · windows` values
 */
export function centreRow(sums, at, windows, base, total, own) {
  for (let w = 0; w < windows; w++) {
    const value = (base[w] + sums[at + w]) / total[w];
    own[w] = value;
    own[windows + w] = value;
  }
  const middle = medianInPlace(own, windows, windows);
  for (let w = 0; w < windows; w++) sums[at + w] = own[w] - middle;
}

/**
 * The quiet band taken out of a cell's values, in place: one nearer to
 * `centre` than `width` becomes 0.
 *
 * @param {Float32Array} values
 * @param {number} at
 * @param {number} windows
 * @param {number} centre
 * @param {number} width
 */
export function quieten(values, at, windows, centre, width) {
  for (let w = at; w < at + windows; w++) if (!(Math.abs(values[w] - centre) >= width)) values[w] = 0;
}

/** The fewest bits that count to `most`: the exponent of the least power of two not under it. */
function bitsOf(most) {
  let bits = 0;
  while (2 ** bits < most) bits++;
  return bits;
}

/**
 * The grid on which `terms` numbers of at most `most` in magnitude add up
 * exactly in float64, in any order and any grouping: how many steps it has a
 * unit, a power of two, at most `2^finest`. A number is put on it by
 * `onGrid`.
 *
 * @param {number} terms
 * @param {number} most
 * @param {number} [finest]
 * @returns {number}
 */
export const sumGrid = (terms, most, finest = 30) => 2 ** Math.min(finest, EXACT_BITS - bitsOf(Math.max(1, terms * most)));

/**
 * The grid whose numbers, of at most `most` in magnitude, have products
 * `terms` of which add up exactly in float64 (`sumGrid`), and which a
 * float32 holds without rounding.
 *
 * @param {number} terms
 * @param {number} most
 * @returns {number}
 */
export function productGrid(terms, most) {
  const free = Math.floor((EXACT_BITS - bitsOf(Math.max(1, terms * most * most))) / 2);
  return 2 ** Math.min(free, 24 - bitsOf(Math.max(1, most)));
}

/** `value` at the nearest step of `grid` (`sumGrid`, `productGrid`). @param {number} value @param {number} grid @returns {number} */
export const onGrid = (value, grid) => Math.round(value * grid) / grid;

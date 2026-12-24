/**
 * @fileoverview The batches a field holds among the cells of a run, and what
 * refuses a correction of them: read of the field's codes before a run
 * (`kernel.sizedBy`), by every kernel that corrects one batch for another.
 *
 * The three refusals are functions of their own, for a kernel takes those its
 * reference's method cannot do without:
 *
 * - `requireBatchOfEveryCell` (`cells-without-batch`): a cell of no batch has
 *   no correction, and leaving it out in silence would misplace it;
 * - `requireTwoBatches` (`one-batch`): of one field, or of several, where one
 *   of two batches is enough;
 * - `requireBatchSizes` (`batch-too-small`): a batch of fewer cells than the
 *   method reads of each.
 *
 * Their words are `../methods/shared.js` `BATCH_REFUSALS`. Numbers and names
 * only: a kernel imports this, so it is part of the kept code of every method
 * that does.
 *
 * @module app/compute/kernels/batches
 */

import { KernelRefusal } from '../../../numerics/refusal.js';

/** The cells a step reads before the page draws. */
const STEP_CELLS = 1 << 18;

/**
 * @typedef {Object} Batch - A category of a batch field that holds a cell of the run
 * @property {number} code - Its place among the field's categories
 * @property {string} name
 * @property {number} cells - The run's cells it holds
 */

/**
 * @typedef {Object} BatchesHeld - What a batch field holds among the cells of a run
 * @property {ReadonlyArray<Batch>} batches - Those with a cell, in the field's order
 * @property {number} without - The cells of no batch
 */

/**
 * The batches of `codes`, each cell's place among the field's categories
 * (below 0: none), in steps a page draws between.
 *
 * @param {Int32Array} codes
 * @param {ReadonlyArray<string>} names - The field's categories, in their order
 * @returns {Generator<undefined, BatchesHeld, void>}
 */
export function* batchesIn(codes, names) {
  const cells = new Float64Array(names.length);
  let without = 0;
  for (let from = 0; from < codes.length; from += STEP_CELLS) {
    const to = Math.min(codes.length, from + STEP_CELLS);
    for (let cell = from; cell < to; cell++) {
      if (codes[cell] < 0) without++;
      else cells[codes[cell]]++;
    }
    if (to < codes.length) yield;
  }
  const batches = [];
  cells.forEach((count, code) => {
    if (count > 0) batches.push(Object.freeze({ code, name: names[code], cells: count }));
  });
  return Object.freeze({ batches: Object.freeze(batches), without });
}

/**
 * The cells crossed with one more field, in steps a page draws between:
 * `of` holds each cell's place among what was crossed before and is given
 * its place among the pairs of those and this field's codes, numbered in the
 * order the cells meet them. Every cell has a code.
 *
 * @param {Int32Array} of - Written
 * @param {Int32Array} codes
 * @param {number} categories - The field's: every code is below it
 * @returns {Generator<undefined, number[], void>} The pairs met, each as `before × categories + code`
 */
export function* crossed(of, codes, categories) {
  const placeOf = new Map();
  const met = [];
  for (let from = 0; from < of.length; from += STEP_CELLS) {
    if (from > 0) yield;
    for (let cell = from, to = Math.min(of.length, from + STEP_CELLS); cell < to; cell++) {
      const pair = of[cell] * categories + codes[cell];
      let place = placeOf.get(pair);
      if (place === undefined) {
        place = met.push(pair) - 1;
        placeOf.set(pair, place);
      }
      of[cell] = place;
    }
  }
  return met;
}

/**
 * Refuse a field that leaves cells of the run with no batch.
 *
 * @param {string} field
 * @param {BatchesHeld} held
 */
export function requireBatchOfEveryCell(field, { without }) {
  if (without > 0) throw new KernelRefusal('cells-without-batch', { field, cells: without });
}

/**
 * Refuse cells that are of one batch: of the one field read, or of each of
 * several (one field of two batches is enough to correct). Asked once every
 * cell is known to have a batch (`requireBatchOfEveryCell`).
 *
 * @param {ReadonlyArray<{field: string, held: BatchesHeld}>} fields
 */
export function requireTwoBatches(fields) {
  if (fields.some(({ held }) => held.batches.length > 1)) return;
  throw new KernelRefusal('one-batch', { fields: fields.map(({ field }) => field), batches: fields.map(({ held }) => held.batches[0].name) });
}

/**
 * Refuse a batch of fewer than `least` cells: the smallest, the first of
 * ties, with how many more there are.
 *
 * @param {string} field
 * @param {BatchesHeld} held
 * @param {number} least
 */
export function requireBatchSizes(field, { batches }, least) {
  const small = batches.filter(({ cells }) => cells < least);
  if (small.length === 0) return;
  const smallest = small.reduce((found, batch) => (batch.cells < found.cells ? batch : found));
  throw new KernelRefusal('batch-too-small', { field, batch: smallest.name, cells: smallest.cells, least, others: small.length - 1 });
}

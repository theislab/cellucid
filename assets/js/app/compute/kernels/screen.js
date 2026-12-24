/**
 * @fileoverview The cells of a perturbation screen among those of a run, for
 * every kernel that compares each perturbation with the control
 * (`edistance.js`, `mixscape.js`): read of the codes of the field that says
 * what was done to each cell, before a run (`kernel.sizedBy`).
 *
 * The control is some categories of that field, taken together (every
 * non-targeting guide is one control); a perturbation is each other category
 * that holds a cell. A cell with no category is of neither.
 *
 * What refuses a run of a screen, the words of which are
 * `../methods/shared.js` `SCREEN_REFUSALS`:
 *
 * - `needs-control`: no control was named, and none was found by its name;
 * - `no-perturbation`: every cell with a category is of the control.
 *
 * Numbers and names only: a kernel imports this, so it is part of the kept
 * code of every method that does.
 *
 * @module app/compute/kernels/screen
 */

import { KernelRefusal } from '../../../numerics/refusal.js';

/** The cells a step reads before the page draws. */
const STEP_CELLS = 1 << 18;

/**
 * @typedef {Object} Target - A perturbation: a category that is not of the control and holds a cell of the run
 * @property {number} code - Its place among the field's categories
 * @property {string} name
 * @property {number} cells - The run's cells it holds
 */

/**
 * @typedef {Object} Screen
 * @property {number} control - The control's cells
 * @property {ReadonlyArray<Target>} targets - In the field's order
 * @property {number} without - The cells of no category
 * @property {number} cells - All of them
 */

/**
 * The control a run reads (`shape.categories`, `resolve.js`), refused where
 * there is none.
 *
 * @param {{categories?: {field: string, categories: string[]}|null}} shape
 * @returns {{field: string, categories: string[]}} As its recipe records it
 */
export function controlOf({ categories = null }) {
  if (categories === null) throw new KernelRefusal('needs-control', {});
  return { field: categories.field, categories: [...categories.categories] };
}

/**
 * The screen `codes` hold, in steps a page draws between.
 *
 * @param {Int32Array} codes - Each cell's place among the field's categories (below 0: none)
 * @param {ReadonlyArray<string>} names - The field's categories, in their order
 * @param {ReadonlyArray<number>} controlCodes - The control's, by their codes
 * @returns {Generator<undefined, Screen, void>}
 */
export function* screenIn(codes, names, controlCodes) {
  const isControl = new Uint8Array(names.length);
  for (const code of controlCodes) isControl[code] = 1;
  const cells = new Float64Array(names.length);
  let control = 0;
  let without = 0;
  for (let from = 0; from < codes.length; from += STEP_CELLS) {
    if (from > 0) yield;
    for (let cell = from, to = Math.min(codes.length, from + STEP_CELLS); cell < to; cell++) {
      const code = codes[cell];
      if (code < 0) without++;
      else if (isControl[code] === 1) control++;
      else cells[code]++;
    }
  }
  const targets = names.flatMap((name, code) => (cells[code] === 0 ? [] : [Object.freeze({ code, name, cells: cells[code] })]));
  return Object.freeze({ control, targets: Object.freeze(targets), without, cells: codes.length });
}

/**
 * Refuse a screen with no perturbation.
 *
 * @param {{field: string}} control
 * @param {Screen} screen
 */
export function requirePerturbation({ field }, { targets }) {
  if (targets.length === 0) throw new KernelRefusal('no-perturbation', { field });
}

/**
 * The groups a chain compares: 0 the control, then each perturbation. Which
 * each of the field's categories is of (−1: one no cell holds), and the
 * cells of each: as read, at their shares of the cells where a price lays
 * the chain out on another count; before the codes are read, every other
 * category a perturbation, each group of one size.
 *
 * @param {{cells: number, categories: {all: ReadonlyArray<string>, codes: ReadonlyArray<number>}, sized?: Screen|null}} shape
 * @returns {{groupOf: number[], sizes: number[]}}
 */
export function screenGroups({ cells, categories, sized = null }) {
  const groupOf = new Array(categories.all.length).fill(-1);
  for (const code of categories.codes) groupOf[code] = 0;
  const codes = sized === null ? [...groupOf.keys()].filter(code => groupOf[code] !== 0) : sized.targets.map(target => target.code);
  codes.forEach((code, at) => { groupOf[code] = at + 1; });
  return { groupOf, sizes: screenSizes(cells, codes.length, sized) };
}

/** The cells of the control and of each of `perturbations`, of `cells` (`screenGroups`). */
function screenSizes(cells, perturbations, sized) {
  if (sized?.cells === cells) return [sized.control, ...sized.targets.map(target => target.cells)];
  const shares = sized === null ? [...new Array(1 + perturbations).fill(1), 0] : [sized.control, ...sized.targets.map(target => target.cells), sized.without];
  const all = shares.reduce((sum, share) => sum + share, 0);
  // Each group ends where its share of the cells does, so the sizes are whole and add up to them.
  let held = 0;
  let end = 0;
  return shares.map(share => {
    const from = end;
    held += share;
    end = Math.floor((held * cells) / all);
    return end - from;
  }).slice(0, -1);
}

/**
 * The highlight pages an analysis compares (Correlation, Gene signature,
 * Quick, Detailed), as groups of the cells a run or a drawing holds
 * (`shared/held-cells.js`): of each page every cell, or those the view showed
 * where it takes those. They are read as the groups of a field are
 * (`DataLayer.getDataForPages` `cellGroups`), so a page that changes while a
 * run reads changes nothing of it.
 *
 * Their `key` is the same while the pages' cells, what is taken of them and
 * their names are: another run of them reads the values kept.
 *
 * @module analysis/data/page-groups
 */

import { cellsWithin } from '../shared/run-cells.js';

/**
 * @typedef {{key: string, groups: Array<{id: string, name: string, cellIndices: Uint32Array}>, leftOut: string[]}} PageGroups
 *   `leftOut`: the names of the pages none of whose cells is shown
 */

/** A number for each list of cells asked for, by which it is known again. @type {WeakMap<Uint32Array, number>} */
const NUMBERS = new WeakMap();
let listsNumbered = 0;

function numberOf(cells) {
  if (!NUMBERS.has(cells)) NUMBERS.set(cells, ++listsNumbered);
  return NUMBERS.get(cells);
}

/** What was taken of a list of cells last: its visible ones, and its first pass. @type {{shown: WeakMap<Uint32Array, {by: object, cells: Uint32Array}>, sampled: WeakMap<Uint32Array, {by: object, cells: Uint32Array}>}} */
const TAKEN = { shown: new WeakMap(), sampled: new WeakMap() };

function takenOf(lists, cells, by, take) {
  const kept = lists.get(cells);
  if (kept?.by === by) return kept.cells;
  const taken = take(cells);
  lists.set(cells, { by, cells: taken });
  return taken;
}

/**
 * A page of which no cell is shown is left out, as a category of no cell is;
 * one that holds none stays, for the run to say so.
 *
 * @param {import('../shared/held-cells.js').HeldCells} cells
 * @param {string[]} pageIds
 * @returns {PageGroups} The cells taken of each page, those in the pass (`cells.sample`)
 */
export function pageGroupsOf(cells, pageIds) {
  const { visible, sample } = cells;
  const pages = cells.getPageCells(pageIds).map(({ pageId, pageName, cellIndices }) => ({
    id: pageId, name: pageName, holds: cellIndices.length > 0,
    cellIndices: visible === null ? cellIndices : takenOf(TAKEN.shown, cellIndices, visible.cells, all => cellsWithin(all, visible.cells)),
  }));
  const leaves = page => page.holds && page.cellIndices.length === 0;
  const groups = pages.filter(page => !leaves(page)).map(({ id, name, cellIndices }) => (
    { id, name, cellIndices: sample === null ? cellIndices : takenOf(TAKEN.sampled, cellIndices, sample.prefix, taken => sample.cells(taken)) }));
  return {
    key: `pages#${JSON.stringify(groups.map(({ id, name, cellIndices }) => [id, name, numberOf(cellIndices)]))}`,
    groups,
    leftOut: pages.filter(leaves).map(page => page.name),
  };
}

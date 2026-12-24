/**
 * @fileoverview The rows of what the Communication page shows, one or two
 * results' together: as its expanded view lists them, as an agent reads them
 * and as a file.
 *
 * Pure (importable in Node).
 *
 * @module analysis/communication/communication-table
 */

import { pairsListed, rowsPassing } from '../../compute/interactions.js';
import { creditedCsvSteps, csvText, toCSVCell } from '../operations/csv-export.js';

/** @typedef {import('./communication-words.js').Shown} Shown */

/**
 * The interactions that pass, from the strongest of the page's ranking on;
 * two results' in turn, since a rank of one is not a rank of the other.
 *
 * @param {Shown} shown
 * @returns {Array<{side: number, row: number}>}
 */
export function interactionRows({ sides, filter, options: { rankBy } }) {
  const passing = sides.map(({ table }) => rowsPassing(table, rankBy, filter));
  const longest = passing.reduce((most, rows) => Math.max(most, rows.length), 0);
  const out = [];
  for (let at = 0; at < longest; at++) {
    passing.forEach((rows, side) => {
      if (at < rows.length) out.push({ side, row: rows[at] });
    });
  }
  return out;
}

/**
 * Every two cell types with how many interactions pass, the most first.
 *
 * @param {Shown} shown
 * @returns {Array<{side: number, source: string, target: string, interactions: number}>}
 */
export function pairRows({ sides, filter }) {
  return sides.flatMap(({ table }, side) => pairsListed(table, rowsPassing(table, 'magnitude', filter)).map(pair => ({ side, ...pair })))
    .sort((a, b) => b.interactions - a.interactions);
}

/** The first column of a file of two results: which one a line is of. */
const resultColumn = ({ sides }) => (sides.length === 1 ? [] : ['result']);
const resultCell = ({ sides }, side) => (sides.length === 1 ? [] : [csvText(sides[side].read.result)]);

/**
 * `pairRows` as CSV, in steps.
 *
 * @param {Shown} shown
 * @param {string[]} credit
 * @returns {Generator<void, Blob, void>}
 */
export function pairsCsvSteps(shown, credit) {
  return creditedCsvSteps(credit, [...resultColumn(shown), 'source', 'target', 'interactions'], (function* () {
    for (const { side, source, target, interactions } of pairRows(shown)) yield [...resultCell(shown, side), csvText(source), csvText(target), interactions];
  }()));
}

/**
 * `interactionRows` as CSV, in steps, each with every column LIANA writes,
 * in its order; a column only one of two results has is empty for the other.
 *
 * @param {Shown} shown
 * @param {Array<{names: string[], columns: Array<Object>}>} whole - Of each side, its whole table (`interaction-reads.js` `whole`)
 * @param {string[]} credit
 * @returns {Generator<void, Blob, void>}
 */
export function interactionsCsvSteps(shown, whole, credit) {
  const header = [...new Set(whole.flatMap(({ columns }) => columns.map(({ name }) => name)))];
  const cellsOf = whole.map(({ names, columns }) => {
    const byName = new Map(columns.map(column => [column.name, column]));
    return header.map(name => {
      const column = byName.get(name);
      if (column === undefined) return () => '';
      if (column.kind === 'numbers') return row => toCSVCell(column.values[row]);
      const texts = (column.kind === 'labels' ? names : column.texts).map(text => csvText(String(text)));
      return row => texts[column.codes[row]];
    });
  });
  return creditedCsvSteps(credit, [...resultColumn(shown), ...header], (function* () {
    for (const { side, row } of interactionRows(shown)) yield [...resultCell(shown, side), ...cellsOf[side].map(cell => cell(row))];
  }()));
}

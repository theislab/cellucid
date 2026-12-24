/**
 * @fileoverview The rows of what the Genome heatmap shows: each group's mean
 * on every chromosome arm, as its expanded view lists them and an agent reads
 * them, and every window as a file.
 *
 * Pure (importable in Node).
 *
 * @module analysis/copy-number/genome-arms
 */

import { armsListed } from '../../compute/genome-table.js';
import { creditedCsvSteps, csvText, toCSVCell } from '../operations/csv-export.js';

/** @typedef {import('./genome-words.js').Shown} Shown */

/** How many windows of the run a stretch of a table holds. */
const spansOf = ({ spans }, { from, to }) => spans.subarray(from, to).reduce((sum, span) => sum + span, 0);

/**
 * The arms of the groups shown, the one furthest from the normal cells first.
 *
 * @param {Shown} shown
 * @returns {Array<{group: string, normal: boolean, arm: string, mean: number, windows: number}>}
 */
export function armRows({ picture: { rows, arms, table } }) {
  const drawn = new Set(arms.map(({ arm }) => arm));
  const normal = new Map(rows.map(row => [row.group, row.normal]));
  return armsListed(table, rows.map(({ group }) => group)).filter(({ arm }) => drawn.has(arm))
    .map(({ group, arm, mean }) => ({ group: table.groups[group], normal: normal.get(group), arm: table.arms[arm].name, mean, windows: spansOf(table, table.arms[arm]) }));
}

/** What each row of `windowRows` holds, by the names the result keeps (`uns['cnv']`): how many genes a window averages, or how many windows an arm. */
export const windowColumns = ({ table }) => ['group', 'chromosome', 'arm', 'start', 'end', table.genes === null ? 'windows' : 'genes', 'mean'];

/**
 * Every window of the groups drawn, a group's together.
 *
 * @param {import('./genome-picture.js').GenomePicture} picture
 * @returns {Generator<Array<string|number>, void, void>}
 */
export function* windowRows({ rows, columns, chromosomes, arms, table }) {
  const named = (stretches, column) => stretches.find(({ to }) => column < to).name;
  const places = Array.from(columns, (window, column) => [named(chromosomes, column), named(arms, column), table.starts[window], table.ends[window], (table.genes ?? table.spans)[window]]);
  for (const { group, name } of rows) {
    for (let column = 0; column < columns.length; column++) yield [name, ...places[column], table.means[group * table.windows + columns[column]]];
  }
}

/**
 * Every window of the groups shown as CSV, in steps.
 *
 * @param {Shown} shown
 * @param {string[]} credit
 * @returns {Generator<void, Blob, void>}
 */
export function windowsCsvSteps({ picture }, credit) {
  return creditedCsvSteps(credit, windowColumns(picture), (function* () {
    for (const cells of windowRows(picture)) yield cells.map(cell => (typeof cell === 'string' ? csvText(cell) : toCSVCell(cell)));
  }()));
}

/**
 * @fileoverview What the Genome heatmap draws of a copy number result
 * (`compute/genome-table.js`): a row a group of cells, a column a window
 * along the genome, the color how far the group's cells lie from the normal
 * ones there.
 *
 * The normal cells, where the rows are of the field they were named by,
 * stand below the others: what a gain or a loss is seen against.
 *
 * Pure (importable in Node).
 *
 * @module analysis/copy-number/genome-picture
 */

import { categoryDisplayName } from '../../actions/targets/names.js';

/** The share of the windows drawn whose color the automatic range tells apart; those beyond it have the darkest. */
const WITHIN_RANGE = 0.99;

/**
 * @typedef {Object} GenomePicture
 * @property {Array<{group: number, name: string, normal: boolean}>} rows - From the top; `group`: its place in the table
 * @property {number} others - How many rows stand above the normal cells'
 * @property {Array<import('../../compute/genome-table.js').Stretch>} chromosomes - Of the columns drawn
 * @property {Array<import('../../compute/genome-table.js').Stretch & {arm: number}>} arms - `arm`: its place in the table
 * @property {Int32Array} columns - The window of the table each column is
 * @property {Int32Array} edges - Where each column starts, in windows of the run, and where the last one ends
 * @property {number} limit - The mean of the darkest color, on either side of 0
 * @property {boolean} beyond - Whether a mean drawn lies beyond it
 * @property {import('../../compute/genome-table.js').GenomeTable} table
 */

/** What of a table is named by an option of groups: every one, or those chosen, in the order of `places`. */
const chosenOf = (names, { mode, ids }, places = [...names.keys()]) => places.filter(place => mode === 'all' || ids.includes(names[place]));

/** The least number that `share` of `values` do not exceed. */
function quantileOf(values, share) {
  const sorted = values.slice().sort();
  return sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
}

/**
 * @param {Pick<import('../../compute/copy-number-reads.js').CopyNumberRead, 'table'|'field'|'normal'> & {listed?: ReadonlyArray<number>}} read - `listed`: the
 *   places of the table's groups in the order the legend of their field lists them (the table's own without it)
 * @param {{rows: {mode: string, ids?: string[]}, chromosomes: {mode: string, ids?: string[]}, order: 'field'|'change', limit: number|null}} options
 * @returns {GenomePicture}
 */
export function genomePicture({ table, field, normal, listed }, { rows: groups, chromosomes: asked, order, limit }) {
  const { means, windows, spans } = table;
  const isNormal = name => field === normal.field && normal.categories.includes(name);
  const shown = chosenOf(table.chromosomes.map(({ name }) => name), asked).map(place => table.chromosomes[place]);
  /** The stretches of `of` on the chromosomes shown, by the columns they take. */
  const placed = (of, more) => {
    let before = 0;
    return shown.flatMap(({ from, to }) => {
      const move = before - from;
      before += to - from;
      return of.flatMap((stretch, place) => (stretch.from >= from && stretch.to <= to ? [{ name: stretch.name, from: stretch.from + move, to: stretch.to + move, ...more(place) }] : []));
    });
  };
  const columns = Int32Array.from(shown.flatMap(({ from, to }) => Array.from({ length: to - from }, (_, at) => from + at)));
  const edges = new Int32Array(columns.length + 1);
  columns.forEach((window, column) => { edges[column + 1] = edges[column] + spans[window]; });
  /** How far a group is from normal on the columns drawn. */
  const changeOf = group => columns.reduce((sum, window) => sum + spans[window] * Math.abs(means[group * windows + window]), 0);
  const chosen = chosenOf(table.groups, groups, listed).map(group => ({ group, name: categoryDisplayName(table.groups[group]), normal: isNormal(table.groups[group]) }));
  if (order === 'change') {
    const change = new Map(chosen.map(({ group }) => [group, changeOf(group)]));
    chosen.sort((a, b) => change.get(b.group) - change.get(a.group));
  }
  const rows = [...chosen.filter(row => !row.normal), ...chosen.filter(row => row.normal)];
  const sizes = new Float64Array(rows.length * columns.length);
  rows.forEach(({ group }, row) => columns.forEach((window, column) => {
    sizes[row * columns.length + column] = Math.abs(means[group * windows + window]);
  }));
  const most = sizes.reduce((highest, size) => Math.max(highest, size), 0);
  const range = limit ?? (quantileOf(sizes, WITHIN_RANGE) || most || 1);
  return {
    rows, others: rows.filter(row => !row.normal).length, columns, edges, limit: range, beyond: most > range, table,
    chromosomes: placed(table.chromosomes, () => ({})), arms: placed(table.arms, arm => ({ arm })),
  };
}

/** The arm of the table a column of the picture lies on. @param {GenomePicture} picture @param {number} column */
export const armAt = ({ arms }, column) => /** @type {{arm: number}} */ (arms.find(({ to }) => column < to)).arm;

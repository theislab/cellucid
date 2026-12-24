/**
 * @fileoverview The tables of Compare results: every gene, or set, of the
 * results compared with its change and adjusted p in each comparison, or why
 * it has none there. A row is a gene, its identifier first, so two
 * comparisons are read across, and a gene not tested in one is said and never
 * looks like one without a change.
 *
 * @module analysis/compare/compare-table
 */

import { csvText, toCSVCell } from '../operations/csv-export.js';
import { rowsOf, whyUntested } from './compared-results.js';
import { PAIR_KINDS } from './compared-pair.js';
import { wholeName } from './compare-words.js';

/** @typedef {import('./compared-results.js').ComparedResults} ComparedResults */

/** The columns of each comparison in the table, after its place among them. */
const COLUMNS = Object.freeze(['change', 'adjusted_p', 'not_tested_because']);

/** A comparison's columns by its place, as every table names them: "1_change". What each is, the lines before the table say. */
const columnsOf = ({ comparisons }) => comparisons.flatMap((_, at) => COLUMNS.map(column => `${at + 1}_${column}`));

/** Each comparison in a line: its place, its name, what its number is, and what it was of. */
const legendLines = ({ comparisons }) => comparisons.map((comparison, at) => {
  const { measure, up, units, told } = comparison;
  return `${at + 1}: ${wholeName(comparison)}; change: ${measure.axis}, above 0: ${up}; ${units}; ${told.test}`;
});

/** What one row says of a gene in every comparison. */
function numbersAt({ comparisons }, rows, place) {
  return comparisons.flatMap((comparison, at) => {
    const row = rows[at][place];
    return row >= 0 ? [comparison.change[row], comparison.adjustedP[row], null] : [null, null, whyUntested(comparison, place, rows[at])];
  });
}

/**
 * The whole table as CSV, in steps: the lines that say what each comparison
 * is, behind a `#` (pandas `comment='#'`, R `comment.char="#"`), then a row a
 * gene.
 *
 * @param {ComparedResults} compared
 * @param {{notes?: string[]}} [words] - Lines more, after the comparisons'
 * @returns {Generator<void, Blob, void>}
 */
export function* comparedCSVSteps(compared, { notes = [] } = {}) {
  const rows = compared.comparisons.map(comparison => rowsOf(compared, comparison));
  const genes = compared.of === 'genes';
  const head = [...(genes ? ['gene_id', 'gene'] : ['set']), ...columnsOf(compared)];
  const parts = [`${[...legendLines(compared), ...notes].map(line => `# ${line.replace(/\s+/g, ' ')}`).join('\n')}\n${head.join(',')}\n`];
  let lines = [];
  for (let place = 0; place < compared.names.length; place++) {
    const name = compared.names[place];
    const cells = [...(genes ? [compared.ids?.[place] ?? name] : []), name];
    lines.push(`${cells.map(csvText).join(',')},${numbersAt(compared, rows, place).map(toCSVCell).join(',')}\n`);
    if (lines.length === 1000) {
      parts.push(lines.join(''));
      lines = [];
    }
    yield;
  }
  parts.push(lines.join(''));
  return new Blob(parts, { type: 'text/csv' });
}

/**
 * The genes named, a row each in every comparison: its change and adjusted p,
 * or why it has none.
 *
 * @param {ComparedResults} compared
 * @param {ReadonlyArray<string>} names - As the result has them
 */
export function namedInEach(compared, names) {
  const rows = compared.comparisons.map(comparison => rowsOf(compared, comparison));
  return {
    columns: [compared.of === 'sets' ? 'set' : 'gene', 'comparison', ...COLUMNS],
    rows: names.flatMap(name => {
      const place = compared.names.indexOf(name);
      const numbers = numbersAt(compared, rows, place);
      return compared.comparisons.map((comparison, at) => [name, wholeName(comparison), ...numbers.slice(COLUMNS.length * at, COLUMNS.length * (at + 1))]);
    }),
  };
}

/**
 * The points of two comparisons, those the picture names first: significant
 * in both, then in one, each by the larger of its changes there.
 *
 * @param {import('./compared-pair.js').ComparedPair} pair
 * @returns {number[]} Places among the pair's points
 */
export function strongestOfPair({ kind, x, y, adjustedX, adjustedY }) {
  const neither = PAIR_KINDS.indexOf('neither');
  // In both, a gene is as strong as its weaker side; in one, as its change there.
  const strength = at => (kind[at] <= 1 ? Math.min(Math.abs(x[at]), Math.abs(y[at])) : Math.abs(kind[at] === 2 ? x[at] : y[at]));
  const group = at => (kind[at] <= 1 ? 0 : 1);
  const p = at => Math.min(adjustedX[at], adjustedY[at]);
  return [...kind.keys()].filter(at => kind[at] !== neither).sort((a, b) => group(a) - group(b) || strength(b) - strength(a) || p(a) - p(b) || a - b);
}

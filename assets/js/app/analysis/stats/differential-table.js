/**
 * @fileoverview A differential expression result as a table: the file, with
 * every gene, and the rows of genes an agent names. The columns
 * follow the question: two groups have each side's numbers, any difference
 * the groups highest and lowest, a change with a number one mean, two
 * responses the change in each.
 *
 * The file names its columns as scanpy's `rank_genes_groups` does, so a table
 * of two groups reads into the same code; a run of several comparisons (each
 * category of a field, each group over the reference) is one long table, a
 * row a gene and comparison.
 *
 * @module analysis/stats/differential-table
 */

import { geneNameColumns, toCSVCell } from '../operations/csv-export.js';
import { commonOfParts, comparisonOf, partsOf, testsOfAny } from './differential-parts.js';
import { UNTESTED_REASONS, rowOfTable } from './differential-rows.js';
import { UNTESTED_SENTENCES } from './differential-run.js';
import { changeNamesOf, lacksReplicates, samplesCompared } from './differential-words.js';
import { overReference } from '../../../words/over-reference.js';
import { geneValueLabel } from '../../../data/expression-words.js';
import { jsonNumber } from '../../../utils/format-units.js';

const fraction = percent => toCSVCell(Number.isFinite(percent) ? percent / 100 : NaN);

/**
 * The cells a run was kept to, every category of them (`cell_type: T cells; B cells`, `visible cells of Page 1`):
 * a file is read away from the page, whose words name the first few.
 */
const scopeText = ({ visible, page, field, categories }) => {
  const of = page !== undefined ? page : field !== undefined ? `${field}: ${categories.join('; ')}` : null;
  return [visible ? 'visible cells' : null, of].filter(part => part !== null).join(' of ');
};

/** The change in each of two responses: a column's name, and the row's number it holds. */
export const changesIn = ({ categories }) => categories.map((category, at) => [`change in ${category}`, ['changeFirst', 'changeSecond'][at]]);

/**
 * The file's columns after the gene's, by the question; the cells it was kept to last, where it was.
 * @returns {Array<[string, (row: any) => string|number]>}
 */
function fileColumns({ question, groups, responses, foldChange, values, within }) {
  const scope = within === null ? null : toCSVCell(scopeText(within));
  const mean = name => toCSVCell(geneValueLabel(name, values));
  const group = key => row => (groups[row[key]] === undefined ? '' : toCSVCell(groups[row[key]].name));
  return [
    ['scores', row => toCSVCell(row.score)],
    // Of values that are not counts, a model's change is a difference of means, and no log2 of a ratio; of two responses it
    // is what they differ by, the change in each beside it.
    [changeNamesOf({ question, foldChange }).file, row => toCSVCell(row.log2FoldChange)],
    ['pvals', row => toCSVCell(row.pValue)],
    ['pvals_adj', row => toCSVCell(row.adjustedPValue)],
    ...(question === 'groups' ? [
      ['pct_nz_group', row => fraction(row.pctA)],
      ['pct_nz_reference', row => fraction(row.pctB)],
      ['auroc', row => toCSVCell(row.auroc)],
      // The groups' means name the values the run read ("mean_a · log1p(norm.)").
      [mean('mean_a'), row => toCSVCell(row.meanA)],
      [mean('mean_b'), row => toCSVCell(row.meanB)],
      ['n_a', row => row.nA],
      ['n_b', row => row.nB],
    ] : [
      ['pct_nz', row => fraction(row.pct)],
      [mean('mean'), row => toCSVCell(row.mean)],
      ['n', row => row.n],
      ...(question === 'any' ? [['highest', group('highest')], ['lowest', group('lowest')]] : []),
      ...(question === 'responses' ? changesIn(responses).map(([name, key]) => [toCSVCell(name), row => toCSVCell(row[key])]) : []),
    ]),
    ...(scope === null ? [] : [['within', () => scope]]),
  ];
}

/** Rows written in one step. */
const ROWS_A_STEP = 500;

/**
 * The file of a result, in steps: every gene of a comparison; or of a run of
 * several, every tested gene of each. Which one comes first: the category in
 * a column named as its field, the group with its reference in `comparison`.
 * After its own p-values come, with a reference, those of any difference
 * among the groups, and of categories, the p-value corrected over the genes
 * of them all. Where genes were read for too few cells of some samples, each
 * row says last how many of the samples it is of; which are not, a list no
 * row can hold, the result's Statistics name.
 *
 * @param {Object} full - A comparison, or `across-samples.js`'s result of several
 * @param {(gene: string) => string} idOf - A gene's identifier, as every file names it
 * @param {(parts: import('./differential-parts.js').RunPart[]) => import('./differential-parts.js').RunPart[]} [listed] - The
 *   order the file has the comparisons in; left out: the run's
 * @returns {Generator<void, Blob, void>}
 */
export function* differentialCSVSteps(full, idOf, listed = parts => parts) {
  const { byCategory, reference } = full;
  const several = byCategory !== undefined || reference !== undefined;
  const genes = several ? full.genes : full.results.map(row => row.gene);
  const names = geneNameColumns(genes, genes.map(gene => idOf(gene)));
  /** Which comparison a row is of, each a column. @type {Array<[string, (part: import('./differential-parts.js').RunPart) => string|null]>} */
  const which = [
    ...(byCategory === undefined ? [] : [[toCSVCell(byCategory.field), ({ category }) => category]]),
    ...(reference === undefined ? [] : [['comparison', ({ group }) => overReference(group, reference)]]),
  ];
  /** @type {ReturnType<typeof fileColumns>} */
  const columns = [
    ...fileColumns(several ? commonOfParts(full) : full.summary),
    ...(reference === undefined ? [] : [['pvals_any', row => toCSVCell(row.pValueOfAny)], ['pvals_any_adj', row => toCSVCell(row.adjustedPValueOfAny)]]),
    ...(byCategory === undefined ? [] : [['pvals_adj_all', row => toCSVCell(row.adjustedPValueOfAll)]]),
  ];
  const tested = partsOf(full).filter(({ table }) => table !== null);
  const lacking = (several ? tested : [full]).some(({ summary }) => summary.replicates !== null && lacksReplicates(summary));
  const parts = [[...which.map(([name]) => name), names.header, ...columns.map(([name]) => name), ...(lacking ? ['samples_compared'] : [])].join(',')];
  function* write({ results, summary }, placeOf, before) {
    const after = lacking ? `,${toCSVCell(samplesCompared(summary))}` : '';
    for (let from = 0; from < results.length; from += ROWS_A_STEP) {
      parts.push(results.slice(from, from + ROWS_A_STEP).map((row, k) => `${before}${names.cells(placeOf(from + k))},${columns.map(([, cell]) => cell(row)).join(',')}${after}`).join('\n'));
      yield;
    }
  }
  if (!several) yield* write(full, at => at, '');
  for (const part of listed(tested)) {
    yield* write(comparisonOf(full, part), at => part.table.gene[at], which.map(([, cell]) => `${toCSVCell(cell(part))},`).join(''));
  }
  return new Blob(parts.map((part, at) => (at === 0 ? part : `\n${part}`)), { type: 'text/csv' });
}

/** Why a gene of the matrix has no row at all: the run was asked for others. */
const NOT_REPORTED = 'Not among the genes this run was asked for';

/** The numbers of a named gene's row after its name, by the question, as `_resultTable` of the form names them. */
function namedColumns({ question, foldChange, responses, replicates }, { byCategory, reference }) {
  const number = (name, key) => [name, row => jsonNumber(row[key])];
  const group = (name, key) => [name, (row, { groups }) => groups[row[key]]?.name ?? null];
  return [
    number(changeNamesOf({ question, foldChange }).row, 'log2FoldChange'), ...(question === 'responses' ? changesIn(responses).map(([name, key]) => number(name, key)) : []), number(question === 'any' ? 'f_statistic' : 'score', 'score'), number('p', 'pValue'), number('p_adjusted', 'adjustedPValue'),
    ...(reference === undefined ? [] : [number('p_adjusted_any', 'adjustedPValueOfAny')]),
    ...(byCategory === undefined ? [] : [number('p_adjusted_over_categories', 'adjustedPValueOfAll')]),
    ...(question === 'groups' ? [number('percent_a', 'pctA'), number('percent_b', 'pctB'), ...(replicates === null ? [number('auroc', 'auroc')] : [])] : [number('percent_expressing', 'pct')]),
    ...(question === 'any' ? [group('highest_in', 'highest'), group('lowest_in', 'lowest')] : []),
  ];
}

/**
 * The rows of named genes in every comparison of a result: of a run of
 * several, a row a gene and comparison tested. A gene not tested has its row
 * too, with why: no test is not "no change".
 *
 * @param {Object} full - A comparison, or `across-samples.js`'s result of several
 * @param {ReadonlyArray<string>} genes - By the names the result has
 * @param {ReadonlyArray<import('./differential-parts.js').RunPart>} [parts] - Those of a run of several, in the order to list them
 * @returns {{columns: string[], rows: Array<Array<string|number|null>>}}
 */
export function namedGenesTable(full, genes, parts = partsOf(full)) {
  const several = full.results === undefined;
  const numbers = namedColumns(commonOfParts(full), full);
  const named = new Set(genes);
  const placeOf = new Map();
  (several ? full.genes : full.results.map(({ gene }) => gene)).forEach((gene, place) => { if (named.has(gene)) placeOf.set(gene, place); });
  const places = new Set(placeOf.values());
  /** Where the named genes are in a table, by their place among the genes of the run. */
  const rowsIn = table => {
    const at = new Map();
    table?.gene.forEach((place, row) => { if (places.has(place)) at.set(place, row); });
    return at;
  };
  // Beside a group's own comparison, the test of any difference among them all.
  const tests = new Map(full.reference === undefined ? [] : testsOfAny(full).map(({ category, table }) => [category, { table, at: rowsIn(table) }]));
  const anyOf = (category, place) => {
    const test = tests.get(category);
    return test?.at.has(place) ? { adjustedPValueOfAny: test.table.adjustedPValue[test.at.get(place)] } : {};
  };
  /** Which comparison a row is of, each a column. */
  const which = [...(full.byCategory === undefined ? [] : [['category', 'category']]), ...(full.reference === undefined ? [] : [['comparison', 'group']])];
  const comparisons = !several
    ? [{ of: [], summary: full.summary, rowOf: place => full.results[place], why: ({ error }) => error ?? null }]
    : parts.flatMap(({ summary, table, untested, ...part }) => {
        if (table === null) return [];
        const at = rowsIn(table);
        return [{
          of: which.map(([, key]) => part[key]), summary,
          rowOf: place => (at.has(place) ? { ...rowOfTable(table, full.genes, at.get(place)), ...anyOf(part.category, place) } : null),
          why: (_row, place) => (untested[place] === 0 ? null : UNTESTED_SENTENCES[UNTESTED_REASONS[untested[place]]](null)),
        }];
      });
  return {
    columns: ['gene', ...which.map(([name]) => name), ...numbers.map(([name]) => name), 'not_tested_because'],
    rows: genes.flatMap(gene => comparisons.map(({ of, summary, rowOf, why }) => {
      const place = placeOf.get(gene);
      const row = place === undefined ? null : rowOf(place);
      return [
        gene, ...of, ...numbers.map(([, value]) => (row === null ? null : value(row, summary))),
        place === undefined ? NOT_REPORTED : why(row, place),
      ];
    })),
  };
}

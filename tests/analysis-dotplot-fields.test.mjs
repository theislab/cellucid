/**
 * Numeric columns of the cells on the dot plot, beside genes or alone
 * (`analysis/ui/analysis-types/dotplot-ui.js`): their means and shares are
 * scanpy's `pl.dotplot` of `obs` columns (`scanpy-reference.json`, key
 * `dotplot.fields`), Automatic scales the colors once what is drawn has
 * more than one unit, the groups are clustered by the fields where no gene
 * is drawn, and the file names each row's gene or field. Split by a second
 * field, the rows are scanpy's of the two fields together (key
 * `dotplot.split`).
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { geneSummaryOf, plottedRows, summaryOfRows, VIOLIN_BINS } from '../assets/js/app/analysis/operations/dotplot-summary.js';
import { createGroupSummaryContext, summarizeGenesByGroup } from '../assets/js/app/analysis/operations/group-expression-summary.js';
import { dotplotOptions } from '../assets/js/app/analysis/options/dotplot-options.js';
import dotplotDefinition from '../assets/js/app/analysis/plots/types/dotplot.js';
import { dotplotGroupOrder, dotplotPlotData } from '../assets/js/app/analysis/ui/analysis-types/dotplot-ui.js';
import { blockOf } from './helpers/dotplot-blocks.mjs';

const { data, dotplot } = JSON.parse(readFileSync(new URL('./fixtures/analysis/scanpy-reference.json', import.meta.url), 'utf8'));

const DISPLAY = { plot: 'dot', swapAxes: false, scale: 'auto', meanOnlyExpressing: false, colorMap: 'Reds', maxDotSize: 'auto', groupOrder: 'field' };
const GENES = ['Gene00', 'Gene10'];
const FIELDS = ['total', 'difference'];

const column = gene => Float32Array.from(data.X, row => row[data.var_names.indexOf(gene)]);
/** The reference's `obs` columns: each cell's sum, and one gene less another. */
const COLUMNS = {
  total: Float32Array.from(data.X, row => row.reduce((sum, value) => sum + value, 0)),
  difference: column('Gene00').map((value, cell) => value - column('Gene01')[cell]),
};

const CONDITIONS = ['ctrl', 'stim'];
const codesOf = (field, categories) => Uint8Array.from(data.obs[field], name => categories.indexOf(name));

/** What a run keeps of rows given by their values over the reference's cells, the groups whole or split by its condition. */
function summaryOf({ genes = [], fields = [], fieldMatrix = null, valuesOf = name => COLUMNS[name] ?? column(name), cutoff = 0, split = false, scope = null }) {
  const { cellRow, sizes, groupCodes, splitCodes, rows } = plottedRows(
    { codes: codesOf('group', dotplot.groups), kept: new Uint8Array(dotplot.groups.length).fill(1) },
    split ? { codes: codesOf('condition', CONDITIONS), categoryCount: CONDITIONS.length } : null, scope,
  );
  const context = createGroupSummaryContext(cellRow, rows.length);
  const parts = [...genes, ...fields].map(name => geneSummaryOf(summarizeGenesByGroup(context, [valuesOf(name)], cutoff, VIOLIN_BINS), 0));
  return {
    groupBy: 'group', cutoff, bins: VIOLIN_BINS, blocks: genes.length > 0 ? [blockOf(genes, { cutoff })] : [], genes, fields, fieldMatrix,
    geneSets: genes.length > 0 ? [{ name: 'Set 1', start: 0, end: genes.length }] : [],
    groups: groupCodes.map(code => dotplot.groups[code]), sizes,
    split: split ? { field: 'condition', categories: splitCodes.map(code => CONDITIONS[code]), rows } : null,
    ...summaryOfRows(parts, rows.length, VIOLIN_BINS),
  };
}

const inOrder = dotplot.groups.map((_, group) => group);

test('fields beside genes: means, shares and the scaled colors are scanpy\'s of obs columns', () => {
  const summary = summaryOf({ genes: GENES, fields: FIELDS });
  assert.deepEqual([dotplot.fields.genes, dotplot.fields.fields], [GENES, FIELDS]);
  for (const [name, scale] of [['plain', 'none'], ['var', 'var']]) {
    const drawn = dotplotPlotData(summary, { ...DISPLAY, scale }, inOrder);
    const expected = dotplot.fields.cases[name];
    drawn.genes.forEach((row, at) => dotplot.groups.forEach((group, g) => {
      const [color, size] = [drawn.color[at * dotplot.groups.length + g], drawn.fraction[at * dotplot.groups.length + g]];
      // scanpy averages in float32: one part in a million of a total of some 40.
      assert.ok(Math.abs(color - expected.color[g][at]) <= 1e-5, `${name} ${group} ${row}: ${color} vs ${expected.color[g][at]}`);
      assert.ok(Math.abs(size - expected.size[g][at]) <= 1e-6, `${name} ${group} ${row}: ${size} vs ${expected.size[g][at]}`);
    }));
  }
});

test('Automatic keeps the means while what is drawn has one unit and scales each row once it has more', () => {
  const activity = ['ulm[Pax6]', 'ulm[Neurog3]'];
  const valuesOf = name => (activity.includes(name) ? COLUMNS.difference : COLUMNS[name] ?? column(name));
  const label = (of, display = DISPLAY) => dotplotPlotData(summaryOf({ valuesOf, ...of }), display, inOrder).scales[0].label;
  assert.equal(label({ genes: GENES }), 'Mean expression');
  assert.equal(label({ fields: ['total'] }), 'Mean');
  assert.equal(label({ fields: activity, fieldMatrix: 'ulm' }), 'Mean', 'the columns of one matrix have one unit');
  assert.equal(label({ fields: FIELDS }), 'Mean, scaled per field');
  assert.equal(label({ genes: GENES, fields: ['total'] }), 'Mean, scaled per gene and field');
  assert.equal(label({ fields: FIELDS }, { ...DISPLAY, scale: 'none' }), 'Mean', 'a scale that was chosen is kept');

  const scaled = dotplotPlotData(summaryOf({ fields: FIELDS }), DISPLAY, inOrder);
  for (let row = 0; row < 2; row++) {
    const colors = scaled.color.subarray(row * dotplot.groups.length, (row + 1) * dotplot.groups.length);
    assert.deepEqual([Math.min(...colors), Math.max(...colors)], [0, 1]);
  }
});

test('fields stand under a bracket of their own after the gene sets; a matrix names its bracket and its columns their rows', () => {
  const beside = dotplotPlotData(summaryOf({ genes: GENES, fields: FIELDS }), DISPLAY, inOrder);
  assert.deepEqual(beside.genes, [...GENES, ...FIELDS]);
  const over = ({ geneSets }) => geneSets.map(({ name, start, end }) => [name, start, end]);
  assert.deepEqual(over(beside), [['Set 1', 0, 2], ['Fields', 2, 4]]);
  assert.equal(beside.sizeLabel, 'Fraction of cells above 0', 'no field "expresses"');
  assert.equal(dotplotPlotData(summaryOf({ genes: GENES }), DISPLAY, inOrder).sizeLabel, 'Fraction of cells expressing');

  const valuesOf = () => COLUMNS.difference;
  const named = dotplotPlotData(summaryOf({ fields: ['ulm[Pax6]', 'ulm[Neurog3]'], fieldMatrix: 'ulm', valuesOf }), DISPLAY, inOrder);
  assert.deepEqual([named.genes, over(named)], [['Pax6', 'Neurog3'], [['ulm', 0, 2]]]);
  // A column that is only numbered says nothing without its matrix.
  const numbered = dotplotPlotData(summaryOf({ fields: ['X_pca[0]', 'X_pca[1]'], fieldMatrix: 'X_pca', valuesOf }), DISPLAY, inOrder);
  assert.deepEqual(numbered.genes, ['X_pca[0]', 'X_pca[1]']);
});

test('split by a second field: a row for each group and category with cells, with scanpy\'s numbers of the two fields together', () => {
  const { rows, color, size } = dotplot.split;
  const summary = summaryOf({ genes: dotplot.genes, split: true });
  assert.deepEqual(summary.split.rows.map(([group, category]) => [summary.groups[group], summary.split.categories[category]]), rows);
  const drawn = dotplotPlotData(summary, DISPLAY, rows.map((_, row) => row));
  assert.deepEqual([drawn.groups, drawn.splits], [rows.map(([group]) => group), rows.map(([, category]) => category)]);
  dotplot.genes.forEach((gene, at) => rows.forEach((row, r) => {
    const [mean, share] = [drawn.color[at * rows.length + r], drawn.fraction[at * rows.length + r]];
    assert.ok(Math.abs(mean - color[r][at]) <= 1e-6 && Math.abs(share - size[r][at]) <= 1e-6, `${row} ${gene}: ${mean}, ${share}`);
  }));

  // Only the treated cells of g1 are in scope: g1 has one row, and a category without a row is none of the plot's.
  const treated = Uint8Array.from(data.obs.group, (name, cell) => (name === 'g1' && data.obs.condition[cell] === 'stim' ? 1 : 0));
  const one = summaryOf({ genes: GENES, split: true, scope: treated });
  assert.deepEqual([one.groups, one.split.categories, one.split.rows, one.sizes], [['g1'], ['stim'], [[0, 0]], [treated.reduce((sum, each) => sum + each, 0)]]);

  // The file names each row's category beside its group.
  const { columns, rows: lines } = dotplotDefinition.exportCSV(drawn);
  assert.deepEqual(columns.slice(0, 3), ['group', 'split', 'gene']);
  assert.deepEqual(lines.filter(line => line.gene === 'Gene00').map(line => [line.group, line.split]), rows);
});

test('groups that are split are ordered as the whole groups are', async () => {
  for (const groupOrder of ['size', 'dendrogram']) {
    const orderOf = split => dotplotGroupOrder(summaryOf({ genes: dotplot.genes, split }), { ...DISPLAY, groupOrder }, null, inOrder);
    const whole = await orderOf(false);
    assert.notDeepEqual(whole, inOrder, `${groupOrder} is another order than the field's`);
    assert.deepEqual(await orderOf(true), whole, groupOrder);
  }
});

test('without genes the groups are clustered by the fields, whatever the size of their numbers', async () => {
  const clustered = { ...DISPLAY, groupOrder: 'dendrogram' };
  const factor = 1e6;
  const fields = ['total', 'difference', 'gene'];
  const values = { ...COLUMNS, gene: column('Gene03') };
  const order = await dotplotGroupOrder(summaryOf({ fields, valuesOf: name => values[name] }), clustered, null);
  assert.deepEqual([...order].sort((a, b) => a - b), inOrder);
  const larger = await dotplotGroupOrder(summaryOf({ fields, valuesOf: name => (name === 'total' ? values.total.map(value => value * factor) : values[name]) }), clustered, null);
  assert.deepEqual(larger, order, 'the same field in another unit orders the groups alike');
});

test('the file names each row\'s gene or field, and what the share is of', () => {
  const fileOf = of => dotplotDefinition.exportCSV(dotplotPlotData(summaryOf(of), { ...DISPLAY, scale: 'none' }, inOrder));
  assert.deepEqual(fileOf({ genes: GENES }).columns, ['group', 'gene', 'gene_group', 'mean', 'fraction_expressing', 'n_cells', 'n_measured']);
  assert.deepEqual(fileOf({ fields: FIELDS }).columns, ['group', 'field', 'mean', 'fraction_above', 'n_cells', 'n_measured']);
  const { columns, rows } = fileOf({ genes: GENES, fields: FIELDS });
  assert.deepEqual(columns, ['group', 'gene', 'gene_group', 'field', 'mean', 'fraction_above', 'n_cells', 'n_measured']);
  assert.deepEqual(rows.slice(1, 3).map(row => [row.group, row.gene, row.gene_group, row.field]), [['g0', 'Gene10', 'Set 1', null], ['g0', null, null, 'total']]);
  // A matrix's column is named in full: the file stands without the plot's bracket.
  const matrix = fileOf({ fields: ['ulm[Pax6]'], fieldMatrix: 'ulm', valuesOf: () => COLUMNS.difference });
  assert.equal(matrix.rows[0].field, 'ulm[Pax6]');
});

test('the option takes distinct numeric fields of the dataset, in the order given', () => {
  const context = {
    categoricalFields: [{ key: 'group', name: 'group', categoryCount: 6 }],
    colorField: null,
    numericFields: () => FIELDS,
    variableExists: (type, key) => type === 'continuous_obs' && FIELDS.includes(key),
  };
  const defaults = dotplotOptions.defaults(context);
  assert.deepEqual(defaults.fields, []);
  const errorsOf = fields => dotplotOptions.validate({ ...defaults, fields }, context).errors.filter(error => error.includes('Numeric fields'));
  assert.deepEqual(errorsOf(['difference', 'total']), []);
  for (const odd of [['total', 'total'], ['n_genes'], 'total', [7]]) assert.equal(errorsOf(odd).length, 1, JSON.stringify(odd));
});

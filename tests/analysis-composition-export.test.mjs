/**
 * The Composition CSV (`composition-ui.js` `tableFile`) against the result an
 * agent reads (`_resultTable`): one table (`compositionTable`), so every
 * column they share holds the same value for every cell type, and the file
 * says what a reader of it alone needs: the samples tested, which each
 * condition's mean is over (paired, those of the pairs, never `n_samples_Liver
 * 14` beside a test of 7 donors), and every sample's proportions, those left
 * out of the test among them.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { analysisActions } from '../assets/js/app/actions/definitions/analysis.js';
import { schemaProblem } from '../assets/js/app/actions/schema.js';
import compositionBars from '../assets/js/app/analysis/plots/types/composition-bars.js';
import { CompositionUI } from '../assets/js/app/analysis/ui/analysis-types/composition-ui.js';
import { samplesInSeveral, testComposition } from '../assets/js/app/analysis/stats/composition-tests.js';
import { papersOfComposition } from '../assets/js/app/analysis/stats/test-papers.js';
import { cardDocument } from './helpers/card-dom.mjs';
import { CATEGORY_LISTING } from './helpers/category-listing.mjs';

/** Split one CSV line (quoted cells with commas allowed). */
function cellsOf(line) {
  const out = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') { cell += '"'; i++; } else if (char === '"') quoted = false; else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { out.push(cell); cell = ''; } else cell += char;
  }
  out.push(cell);
  return out;
}

/**
 * Three donors in Liver and Spleen (pairs), one donor in Liver only and one in
 * Spleen only; four cell types, one ("Mono, classical") with a comma, one
 * ("Langerhans") with cells in one pair only.
 */
function pairedComposition({ paired }) {
  const units = [
    { sample: 'D1', condition: 'Liver', label: 'D1 · Liver' }, { sample: 'D1', condition: 'Spleen', label: 'D1 · Spleen' },
    { sample: 'D2', condition: 'Liver', label: 'D2 · Liver' }, { sample: 'D2', condition: 'Spleen', label: 'D2 · Spleen' },
    { sample: 'D3', condition: 'Liver', label: 'D3 · Liver' }, { sample: 'D3', condition: 'Spleen', label: 'D3 · Spleen' },
    { sample: 'D4', condition: 'Liver', label: 'D4' },
    { sample: 'D5', condition: 'Spleen', label: 'D5' },
  ];
  const unitSample = Int32Array.of(0, 0, 1, 1, 2, 2, 3, 4);
  const conditionOfUnit = Int32Array.of(0, 1, 0, 1, 0, 1, 0, 1);
  const types = ['Kupffer-like', 'Mono, classical', 'DC1', 'Langerhans'];
  const counts = Uint32Array.from([
    [50, 4, 61, 3, 47, 6, 30, 2],
    [100, 80, 120, 95, 90, 70, 60, 40],
    [5, 30, 4, 28, 6, 35, 2, 20],
    // Cells in one pair (D1's spleen) and in D5: paired, too few pairs to test.
    [0, 2, 0, 0, 0, 0, 0, 1],
  ].flat());
  const testResult = testComposition({
    counts, typeCount: types.length, unitCount: units.length, conditionOfUnit, conditionCount: 2,
    samples: true, unitSample, paired, method: 'logit', correction: 'bh',
  });
  return {
    types, units, counts, conditionOfUnit, conditions: ['Liver', 'Spleen'], test: testResult,
    totalCells: counts.reduce((sum, value) => sum + value, 0),
    fields: { cellTypes: 'cell_type', samples: 'donor', condition: 'organ' }, asked: [], reference: 'Liver', number: null,
    method: 'logit', correction: 'bh',
    samples: ['D1', 'D2', 'D3', 'D4', 'D5'],
    splitSamples: ['D1', 'D2', 'D3'],
    samplesInBoth: samplesInSeveral(unitSample),
    sharedDonors: null,
    without: [],
    moved: [],
  };
}

/** A Composition panel over a dataset whose fields are listed in these orders (none: as the file has them). */
function compositionUi(orders = {}) {
  const field = (key, categories) => ({ key, categories, _categoryOrder: orders[key] ?? null });
  const fields = [
    field('cell_type', ['Kupffer-like', 'Mono, classical', 'DC1', 'Langerhans']), field('organ', ['Liver', 'Spleen']),
    field('donor', ['D1', 'D2', 'D3', 'D4', 'D5']),
  ];
  return Object.assign(Object.create(CompositionUI.prototype), { dataLayer: { ...CATEGORY_LISTING, state: { obsData: { fields } } } });
}

function exported(composition) {
  const ui = compositionUi();
  ui._lastResult = { composition, subtitle: 'cell_type by organ' };
  ui._cellsOf = { name: 'Page a' };
  ui._resultInputs = null;
  const file = ui.tableFile();
  const [header, ...lines] = file.csv.split('\n').map(cellsOf);
  const table = ui._resultTable({ composition }, Infinity);
  return { file, header, lines, table, about: ui.describeResult(Infinity).about, ran: ui.describeRun() };
}

for (const paired of [true, false]) {
  test(`the ${paired ? 'paired' : 'unpaired'} composition CSV is the result table, plus the statistic and the samples behind each number`, () => {
    const composition = pairedComposition({ paired });
    const { file, header, lines, table, about, ran } = exported(composition);
    assert.equal(file.name, 'Composition, cell_type by organ in Page a');
    // The step that made it says the same: the types, the samples of each condition, the test and its correction.
    assert.equal(ran, `4 types of "cell_type" among 991 cells; "Spleen" (${paired ? 3 : 4} samples) against "Liver" (${paired ? 3 : 4} samples), samples of "donor"${paired ? ', paired; Moderated t-test (paired)' : '; Moderated t-test'} of logit proportions, Benjamini-Hochberg over the types tested`);
    // Every column the result shows is in the file, in the same order. The file has each sample's proportions; an agent
    // reads the conditions' means, and where each sample's are.
    assert.deepEqual(header.filter(column => table.columns.includes(column)), table.columns);
    const perSample = composition.units.map(unit => `proportion_${unit.label}`);
    assert.deepEqual(header.slice(-perSample.length), perSample);
    assert.deepEqual(table.columns.filter(column => column.startsWith('proportion_')), []);
    assert.match(table.about.proportions, /each sample's own are not listed: field_summary of cell_type by donor counts its cells, and the CSV has them$/);
    // How many types differ, of those tested, as the result line counts them: the rows an agent has may be cut.
    const differ = [...composition.test.adjustedP].filter(p => p <= 0.05).length;
    const tested = [...composition.test.adjustedP].filter(p => !Number.isNaN(p)).length;
    assert.equal(tested, paired ? 3 : 4, 'paired, Langerhans is in one pair: not tested');
    assert.equal(table.about.significance, `${differ} of ${tested} cell types differ (adj. p ≤ 0.05)`);
    assert.equal(lines.length, composition.types.length, 'every cell type');
    assert.equal(table.rows.length, composition.types.length);
    for (const [at, row] of table.rows.entries()) {
      const line = lines[at];
      for (const [column, value] of table.columns.map((name, index) => [name, row[index]])) {
        const text = line[header.indexOf(column)];
        if (value === null) assert.equal(text, '', `${row[0]} ${column}: a missing value is an empty cell`);
        else if (typeof value === 'number') assert.equal(Number(text), value, `${row[0]} ${column}`);
        else assert.equal(text, value, `${row[0]} ${column}`);
      }
      const type = composition.types.indexOf(row[0]);
      const statistic = line[header.indexOf('statistic')];
      // A missing value is an empty cell, read back as NaN.
      assert.equal(statistic === '' ? NaN : Number(statistic), composition.test.statistic[type], `${row[0]} statistic`);
    }
    // Its model of the samples' shares is propeller's, fitted as limma fits; ranks are a textbook test.
    assert.match(papersOfComposition(composition), /^Phipson B, et al\. propeller: .*10\.1093\/bioinformatics\/btac582; Ritchie ME, et al\. limma .*10\.1093\/nar\/gkv007$/);
    assert.equal(papersOfComposition({ test: { ...composition.test, model: null } }), null);
    // The ratio says of which over which.
    assert.ok(header.includes('log2_ratio_Spleen_over_Liver'), header.join());
    // The ratio itself stands beside its log2, so that nobody says the one for the other: that of the two means.
    const at = name => table.columns.indexOf(name);
    for (const row of table.rows) {
      const [liver, spleen] = [row[at('mean_proportion_Liver')], row[at('mean_proportion_Spleen')]];
      if (liver > 0) assert.equal(row[at('ratio_Spleen_over_Liver')], Number((spleen / liver).toPrecision(3)), row[0]);
      else assert.equal(row[at('ratio_Spleen_over_Liver')], 'Inf', row[0]);
    }
    // The samples tested, which each condition's mean is over: paired, those with cells in both (D4 and D5 are not).
    assert.deepEqual(lines.map(line => [line[header.indexOf('n_samples_Liver')], line[header.indexOf('n_samples_Spleen')]]),
      lines.map(() => (paired ? ['3', '3'] : ['4', '4'])));
    if (paired) {
      // Each type's test took the pairs holding its cells: said, so the file is not read as a
      // test over four samples each, nor Langerhans as tested over three pairs.
      assert.equal(composition.test.pairs, 3);
      assert.deepEqual(lines.map(line => [line[0], line[header.indexOf('n_pairs')], line[header.indexOf('test')]]).sort(), [
        ['DC1', '3', 'Moderated t-test (paired)'], ['Kupffer-like', '3', 'Moderated t-test (paired)'],
        ['Langerhans', '1', 'too few pairs'], ['Mono, classical', '3', 'Moderated t-test (paired)'],
      ]);
      assert.equal(lines.find(line => line[0] === 'Langerhans')[header.indexOf('p_value')], '', 'not tested: an empty cell');
      assert.match(table.about.pairing, /^paired: 3 samples of donor in both conditions; 2 units of a sample in one condition only left out; each type tested over the pairs holding its cells, a type in fewer than 3 not tested \(test: too few pairs\); mean proportions and the log2 ratio are over the pairs' samples, as the test reads them$/);
    } else {
      assert.equal(header.includes('n_pairs'), false, 'no pairs unpaired');
    }
    // The line gives the answer, of the types that could be tested, and who was tested; its (i) who was not.
    const line = Object.create(CompositionUI.prototype)._resultSay({ composition });
    assert.equal(line.text, `${differ} of ${tested} types differ · ${paired ? '3 pairs' : '4 vs 4 samples'}`);
    assert.equal(line.facts[0].value, paired
      ? "Spleen against Liver within each of the 3 samples (donor) with cells in both conditions, by each type's share of its cells. 2 samples with one of them only are drawn, and left out of the test and the means."
      : "Spleen (4 samples) against Liver (4 samples), by each type's share of a sample's cells (donor).");
    // What an agent is told is what the action says it gives.
    const told = analysisActions.find(action => action.type === 'analysis.result').result.properties.about;
    assert.equal(schemaProblem(told, about), null);
    // Three of the five samples are in both conditions: not paired, the result offers it.
    assert.deepEqual(about.cautions, paired ? undefined : [
      '3 split samples: Samples spanning conditions are counted once per condition: D1, D2, D3',
      'Pairs not used: 3 samples (donor) are in both groups and tested as if each were several. Pair samples compares each with itself, which finds more.',
    ]);
    // Samples that are several of one donor: said as the line says it, with the field to choose.
    const sharedDonors = { field: 'patient', of: 'donor', samples: 5, donors: 4, mostInOneGroup: 2, fewestInAGroup: 3, everyDonorInBoth: false, example: { donor: 'P1', samples: ['D1', 'D2'] } };
    const said = exported({ ...composition, sharedDonors }).about.cautions.find(caution => caution.startsWith('Samples of one donor'));
    assert.match(said, /^Samples of one donor: The 5 samples \(donor\) are of 4 donors \(patient\): D1 and D2 are all of P1\. .* Samples should be patient\.$/);
    // A label with a comma stays one cell.
    assert.ok(lines.some(line => line[0] === 'Mono, classical'));
  });
}

test('a cell type with no cells in one condition stands in the table with its test, its log2 ratio written as endless', t => {
  const dom = cardDocument(t);
  const read = conditions => {
    const composition = { ...pairedComposition({ paired: false }), conditions };
    // Langerhans cells are in the second condition only; the other way round, in the first only.
    if (conditions[0] === 'Spleen') {
      const mean = composition.test.meanProportion;
      composition.test = {
        ...composition.test,
        meanProportion: mean.map((_, at) => mean[at % 2 === 0 ? at + 1 : at - 1]), log2Ratio: composition.test.log2Ratio.map(ratio => -ratio),
      };
    }
    const ui = compositionUi();
    ui._lastResult = { composition };
    const container = dom.createElement('div');
    ui._renderModalAnnotations(container);
    const titles = container.querySelectorAll('thead button').map(button => button.textContent);
    assert.deepEqual(titles, ['Cell type', 'log2 ratio', 'Adj. p', ...conditions.map(name => `Mean ${name}`), 'Statistic', 'p'], 'what answers, then what explains it');
    // Which way the ratio goes is said once, over the table.
    assert.equal(container.querySelector('.data-table-note').textContent, `log2 ratio: ${conditions[1]} over ${conditions[0]}`);
    return container.querySelectorAll('tbody tr').map(line => Object.fromEntries(line.children.map((cell, at) => [titles[at], cell.textContent])));
  };
  const rows = read(['Liver', 'Spleen']);
  assert.equal(rows.length, 4, 'every cell type');
  const absent = rows.find(row => row['Cell type'] === 'Langerhans');
  assert.equal(absent['Mean Liver'], '0.0%');
  assert.equal(absent['log2 ratio'], '∞');
  assert.match(absent.p, /^\d/, 'it is tested');
  // The file and the table a script reads name it in the word R and Python read back as the number.
  const { header, lines, table } = exported(pairedComposition({ paired: false }));
  assert.equal(lines.find(line => line[0] === 'Langerhans')[header.indexOf('log2_ratio_Spleen_over_Liver')], 'Inf');
  assert.equal(table.rows.find(row => row[0] === 'Langerhans')[table.columns.indexOf('log2_ratio_Spleen_over_Liver')], 'Inf');
  assert.equal(read(['Spleen', 'Liver']).find(row => row['Cell type'] === 'Langerhans')['log2 ratio'], '-∞');
  assert.ok(rows.filter(row => row !== absent).every(row => /^-?\d+\.\d\d$/.test(row['log2 ratio'])));
});

test('without a condition the CSV is the counts per unit', () => {
  const composition = { ...pairedComposition({ paired: false }), test: null, conditions: [], reference: null };
  const ui = compositionUi();
  ui._lastResult = { composition, subtitle: 'cell_type' };
  ui._resultInputs = null;
  const file = ui.tableFile();
  assert.equal(file.name, 'Composition, cell_type, counts');
  assert.equal(file.csv.split('\n')[0], 'cell_type,D1 · Liver,D1 · Spleen,D2 · Liver,D2 · Spleen,D3 · Liver,D3 · Spleen,D4,D5');
  // As the fields' legends list them: the types, the samples and, of a sample in two conditions, the conditions.
  const listed = compositionUi({ cell_type: [2, 0, 1, 3], donor: [4, 2, 0, 1, 3], organ: [1, 0] });
  listed._lastResult = { composition };
  const [header, ...lines] = listed.tableFile().csv.split('\n').map(cellsOf);
  assert.deepEqual(header, ['cell_type', 'D5', 'D3 · Spleen', 'D3 · Liver', 'D1 · Spleen', 'D1 · Liver', 'D2 · Spleen', 'D2 · Liver', 'D4']);
  assert.deepEqual(lines.map(([type]) => type), ['DC1', 'Kupffer-like', 'Mono, classical', 'Langerhans']);
  assert.deepEqual(lines[1].slice(1).map(Number), [2, 6, 47, 4, 50, 3, 61, 30], 'each unit its own cells');
});

test('a tested composition in other orders: its rows and its bars follow the legends, the reference stays first of its conditions, every number the same', () => {
  const composition = { ...pairedComposition({ paired: false }), samples: ['D1', 'D2', 'D3', 'D4', 'D5'], typeColors: ['#1', '#2', '#3', '#4'], conditionColors: ['#5', '#6'] };
  const inFile = compositionUi();
  const listed = compositionUi({ cell_type: [3, 2, 1, 0], organ: [1, 0] });
  for (const ui of [inFile, listed]) ui._lastResult = { composition };
  const table = ui => {
    const [header, ...lines] = ui.tableFile().csv.split('\n').map(cellsOf);
    return { header, rows: new Map(lines.map(line => [line[0], Object.fromEntries(line.map((cell, at) => [header[at], cell]))])) };
  };
  const [before, after] = [table(inFile), table(listed)];
  assert.deepEqual(after.header.filter(name => name.startsWith('mean_proportion_')), ['mean_proportion_Liver', 'mean_proportion_Spleen']);
  assert.deepEqual([...after.header].sort(), [...before.header].sort());
  for (const [type, row] of before.rows) assert.deepEqual(after.rows.get(type), row, type);
  const { bars } = listed._plotData(composition, { barsBy: 'condition', order: 'field', values: 'count' });
  assert.deepEqual([bars.types, bars.bars.map(bar => bar.label)], [['Langerhans', 'DC1', 'Mono, classical', 'Kupffer-like'], ['Liver', 'Spleen']]);
  assert.deepEqual([...bars.values].slice(0, 2), [0, 3]);
});

test('bars by sample stand under their conditions in the conditions\' order, each sample\'s bar its own counts', () => {
  // The samples' order puts the last condition first: S1 is Late, S2 Early, S3 Mid, S4 Early.
  const units = [
    { sample: 'S1', condition: 'Late', label: 'S1' }, { sample: 'S2', condition: 'Early', label: 'S2' },
    { sample: 'S3', condition: 'Mid', label: 'S3' }, { sample: 'S4', condition: 'Early', label: 'S4' },
  ];
  const composition = {
    types: ['AT1', 'AT2'], without: [], typeColors: ['#111111', '#222222'], units, conditions: ['Early', 'Mid', 'Late'],
    conditionColors: ['#333333', '#444444', '#555555'], conditionOfUnit: Int32Array.of(2, 0, 1, 0), samples: ['S1', 'S2', 'S3', 'S4'], test: null, number: null,
    fields: { cellTypes: 'type', samples: 'sample', condition: 'stage' },
    counts: Uint32Array.from([[1, 2, 3, 4], [9, 8, 7, 6]].flat()),
  };
  const { bars } = compositionUi()._plotData(composition, { barsBy: 'sample', order: 'field', values: 'count' });
  assert.deepEqual(bars.bars.map(bar => [bar.group, bar.label]), [['Early', 'S2'], ['Early', 'S4'], ['Mid', 'S3'], ['Late', 'S1']]);
  // Row by type, a column by bar: each bar holds its own sample's cells.
  assert.deepEqual([...bars.values], [2, 4, 3, 1, 8, 6, 7, 9]);
  // By condition, the conditions' sums in their order.
  const { bars: summed } = compositionUi()._plotData(composition, { barsBy: 'condition', order: 'field', values: 'count' });
  assert.deepEqual([summed.bars.map(bar => bar.label), [...summed.values]], [['Early', 'Mid', 'Late'], [6, 3, 1, 14, 7, 9]]);
});

test('two conditions of the same samples are a bar each, which says its condition and its sample', () => {
  const bars = [['Before', 'D1'], ['Before', 'D2'], ['After', 'D1'], ['After', 'D2']].map(([group, label]) => ({ group, label }));
  const drawn = (each, values) => compositionBars.buildTraces({ bars: { types: ['AT1'], typeColors: ['#111111'], bars: each, values: Float64Array.from(values), among: '', proportions: false }, strips: null }, {});
  const [trace] = drawn(bars, [1, 2, 3, 4]);
  assert.equal(new Set(trace.x).size, 4);
  assert.deepEqual([trace.customdata, trace.y], [['Before · D1', 'Before · D2', 'After · D1', 'After · D2'], [1, 2, 3, 4]]);
  // A bar of its condition's own name says it once, and so does one of no condition.
  assert.deepEqual(drawn([{ group: 'Before', label: 'Before' }, { group: '', label: 'D1' }], [3, 7])[0].customdata, ['Before', 'D1']);
});

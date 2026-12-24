/** The new columns of Add facts from a table: what each says of itself, what stands in its way, and the step they make. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  columnOfLabels, factsParamsOf, heldBy, isMade, newColumn, readOf, saidOfSamples, samplesByCategory, whyNotMade, whyNotNamed
} from '../assets/js/app/ui/modules/from-table-columns.js';
import { mayMeasure, namesAmount } from '../assets/js/app/utils/field-roles.js';

const DONORS = ['D1', 'D2', 'D3', 'D4'];
const given = (name, texts, more = {}) => newColumn(DONORS, { name, origin: 'table', texts, ...more });

test('the columns that are on make one step, a row a donor that has a value; one with none, or with rows that differ, is left out and says why', () => {
  const columns = [
    given('Age', ['63', '>89', null, '70']),
    given('Sex', ['F', 'M', null, 'F']),
    given('Site', ['A', 'A', 'B', 'B'], { on: false }),
    given('Empty', [null, null, null, null]),
    given('Visit', ['1', null, null, '1'], { differ: new Map([[1, ['1', '2']], [2, ['1', '3']]]) }),
  ];
  assert.deepEqual(factsParamsOf('donor_id', DONORS, columns, 'patients.csv, Patient'), {
    field: { source: 'obs', key: 'donor_id' },
    columns: [{ name: 'Age', kind: 'continuous' }, { name: 'Sex', kind: 'categorical' }],
    rows: [{ category: 'D1', values: [63, 'F'] }, { category: 'D2', values: [null, 'M'] }, { category: 'D4', values: [70, 'F'] }],
    from: 'patients.csv, Patient',
  });
  assert.deepEqual(columns.map(column => whyNotMade(column, DONORS)), [null, null, null, 'no value yet', 'not added: D2 has 1 and 2; 1 other too']);
  assert.deepEqual([heldBy(columns[0]), heldBy(columns[1])], ['2 numbers, none for >89', '3 values']);
  // The person settles it: the two that differed typed, and the word given a number.
  columns[4].typed.set(1, '2').set(2, '3');
  columns[0].typed.set(1, '91');
  const settled = factsParamsOf('donor_id', DONORS, columns, null);
  assert.deepEqual(settled.columns.map(({ name }) => name), ['Age', 'Sex', 'Visit']);
  assert.deepEqual(settled.rows.map(({ values }) => values[0]), [63, 91, null, 70]);
  assert.equal(Object.hasOwn(settled, 'from'), false);
  // Chosen as categories, the numbers are words.
  assert.deepEqual(readOf({ ...columns[1], texts: ['1', '2', null, '1'], kind: 'categorical' }).values, ['1', '2', null, '1']);
  assert.equal(factsParamsOf('donor_id', DONORS, [newColumn(DONORS)], null), null);
});

test('a number that could be read two ways is asked before the column is made, and how it was read is said', () => {
  const pasted = newColumn(DONORS, { name: 'cells', origin: 'table', texts: DONORS.map((_, at) => ['1,250', '900', null][at] ?? null), separator: '\t' });
  assert.deepEqual([isMade(pasted), whyNotMade(pasted, DONORS)], [false, 'not added: does 1,250 mean 1250 or 1.25?']);
  assert.equal(factsParamsOf('donor_id', DONORS, [pasted], 'a'), null);
  for (const [decimal, number, held] of [['.', 1250, '2 numbers (1,250 is 1250)'], [',', 1.25, '2 numbers (1,250 is 1.25)']]) {
    const chosen = { ...pasted, kind: 'continuous', decimal };
    assert.deepEqual([whyNotMade(chosen, DONORS), heldBy(chosen)], [null, held]);
    assert.deepEqual(factsParamsOf('donor_id', DONORS, [chosen], 'a').rows.map(({ values }) => values[0]), [number, 900]);
  }
  // As words there is nothing to ask; a decimal comma elsewhere in the column settles it, and is told.
  assert.equal(whyNotMade({ ...pasted, kind: 'categorical' }, DONORS), null);
  const settled = { ...pasted, typed: new Map([[1, '1,5']]) };
  assert.deepEqual([whyNotMade(settled, DONORS), heldBy(settled)], [null, '2 numbers (1,250 is 1.25)']);
  // The numbers of labels are written with a point by this page: nothing to ask of them.
  const labels = columnOfLabels(['1.234 mg', '2.345 mg'], '# mg', 'dose');
  assert.deepEqual([whyNotMade(labels, ['1.234 mg', '2.345 mg']), heldBy(labels)], [null, '2 numbers']);
});

test('a number read from the labels stays one: the step holds the wording, with a row only for what was typed', () => {
  const stages = ['7-week-old stage', '9-week-old stage', '8-month-old stage'];
  const column = columnOfLabels(stages, '#-week-old stage', 'weeks');
  assert.deepEqual(readOf(column).values, [7, 9, null], 'months are no weeks');
  assert.deepEqual(factsParamsOf('stage', stages, [column], null), {
    field: { source: 'obs', key: 'stage' }, columns: [{ name: 'weeks', kind: 'continuous', labels: '#-week-old stage' }], rows: [],
  });
  column.typed.set(2, '35');
  assert.deepEqual(factsParamsOf('stage', stages, [column], null).rows, [{ category: '8-month-old stage', values: [35] }]);
  // One taken out by hand is said by no wording: the rows say them all.
  column.typed.set(0, '');
  const { columns: [made], rows } = factsParamsOf('stage', stages, [column], null);
  assert.deepEqual([made, rows], [{ name: 'weeks', kind: 'continuous' }, [{ category: '9-week-old stage', values: [9] }, { category: '8-month-old stage', values: [35] }]]);
});

test('a name must be there, its own, and no other field\'s', () => {
  const taken = name => name === 'sex';
  const columns = [given('', ['1', '2', null, null]), given(' age ', ['1', '2', null, null]), given('age', ['1', '2', null, null]), given('sex', ['F', 'M', null, null]), given('bmi', ['1', '2', null, null])];
  assert.deepEqual(columns.map(column => whyNotNamed(column, columns, taken)), ['needs a name', 'two columns of this name', 'two columns of this name', 'a field has this name', null]);
});

test('Samples lists it by the rule it has, told in the same words, also where the facts are of something the samples have', () => {
  const field = { codes: Uint8Array.of(0, 0, 1, 1, 2, 2, 3, 3, 255), missingCode: 255 };
  const own = samplesByCategory(field, field);
  assert.equal(own.samples.unitCount, 4);
  assert.deepEqual([
    given('age', ['63', '70', '55', null]), given('site', ['A', 'A', 'B', 'B']), given('cohort', ['A', 'A', 'A', 'A']), given('name', ['a', 'b', 'c', 'd']),
  ].map(column => saidOfSamples(own, column)), [
    'Samples will list it', 'Samples will list it', 'not listed by Samples: the same in every sample', 'not listed by Samples: 4 categories for 4 samples',
  ]);
  // Facts about conditions: samples 0 and 1 hold cells of both, so a dose differs within them.
  const doses = samplesByCategory({ codes: Uint8Array.of(0, 0, 1, 1), missingCode: 255 }, { codes: Uint8Array.of(0, 1, 0, 1), missingCode: 255 });
  assert.equal(saidOfSamples(doses, newColumn(['low', 'high'], { name: 'dose', texts: ['1', '10'] })), 'not listed by Samples: differs within a sample');
});

test('numbers in labels are offered where they measure, never where they name', () => {
  assert.deepEqual(['development_stage', 'age', 'dose', 'time_point', 'days_post_infection'].map(namesAmount), [true, true, true, true, true]);
  assert.deepEqual(['leiden', 'cell_type', 'phase', 'donor_id', 'development_stage_ontology_term_id', 'tissue'].map(mayMeasure), [false, false, false, false, false, false]);
  assert.deepEqual([mayMeasure('group'), namesAmount('group')], [true, false]);
});

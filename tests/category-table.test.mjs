/**
 * A table of facts about donors, as people have it (`data/category-table.js`,
 * `formats/text/table-text.js`, `utils/label-numbers.js`): which row is of
 * which donor, what is said where a donor is written otherwise, twice or not
 * at all, and which columns and labels are numbers.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { categoriesOfNames, columnsNaming, factsOfTable, isLikelyOf, readColumn } from '../assets/js/data/category-table.js';
import { tableOfText, textOfBytes } from '../assets/js/formats/text/table-text.js';
import { numberOfText, numberWordings, numbersInWording } from '../assets/js/utils/label-numbers.js';

/** The pairs found, `name → donor`, a `~` before those spelled otherwise. */
const pairs = (names, donors) => [...categoriesOfNames(names, donors)].map(([name, { category, spelled }]) => `${spelled ? '~' : ''}${name} → ${donors[category]}`).sort();
const facts = (text, by, donors, options) => factsOfTable(tableOfText(text), by, donors, options);
const columnOf = (table, name) => table.columns.find(column => column.name === name);

test('a name is found as written, or spelled otherwise where nothing else could be meant', () => {
  // Case, separators and the zeros before a number.
  assert.deepEqual(pairs(['C1 A', 'donor-02', 'P7', '1.0', 'MÜLLER 3'], ['c1_A', 'Donor 2', 'p 07', '001', 'müller_3']),
    ['~1.0 → 001', '~C1 A → c1_A', '~MÜLLER 3 → müller_3', '~P7 → p 07', '~donor-02 → Donor 2']);
  // As written goes first, and a name it takes is still one that the other could mean.
  assert.deepEqual(pairs(['1', '2'], ['1', '001', '2']), ['1 → 1', '2 → 2']);
  assert.deepEqual(pairs(['001', '1'], ['1']), ['1 → 1']);
  assert.deepEqual(pairs(['p1', 'P-1'], ['P 1']), [], 'two names of the table are never one donor');
  assert.deepEqual(pairs(['P 1'], ['p1', 'P-1']), [], 'a name of the table is never two donors');
  // Another name, however near.
  for (const [name, donor] of [
    ['11', '1.1'], ['1-1', '11'], ['P11', 'P1 1'], ['P10', 'P1'], ['1.5', '1-5'], ['CD4+', 'CD4-'], ['CD4', 'CD4-'], ['-1', '1'], ['>89', '89'],
    ['Donor 1', '1'], ['A1', 'B1'], ['1,250', '1.25'], ['S1.10', 'S1.1'], ['9007199254740993', '9007199254740992'], ['1E3', '1000'], ['P1a', 'P1'], ['', 'P1'],
  ]) assert.deepEqual(pairs([name], [donor]), [], `"${name}" is not "${donor}"`);
});

test('whatever the list, a donor has one name of the table at most, and a name one donor', () => {
  // Every spelling of a few donors, on both sides in every mixture.
  const spellings = ['1', '01', '001', '1.0', '1.', 'P1', 'p1', 'P 1', 'P-1', 'P_01', 'P01', 'P1 ', 'p.1', '1P', '1-P', 'P1-', 'P11', 'P1 1', 'P1.1', 'P1-1', '11', '1 1', '1-1', '1.1', '1,1', 'ⓟ1', 'Ｐ1', 'İ1', 'i1', '#1', '+1', '-1', '−1'];
  let state = 7;
  const next = bound => { state = (state * 1103515245 + 12345) % 2147483648; return state % bound; };
  for (let round = 0; round < 3000; round++) {
    const draw = () => spellings.filter(() => next(3) === 0);
    const names = draw();
    const donors = draw();
    const found = categoriesOfNames(names, donors);
    const taken = [...found.values()].map(({ category }) => category);
    assert.equal(new Set(taken).size, taken.length, JSON.stringify({ names, donors }));
    for (const name of names) if (donors.includes(name)) assert.deepEqual(found.get(name), { category: donors.indexOf(name), spelled: false });
    // The order of the lists decides nothing.
    const turned = categoriesOfNames([...names].reverse(), [...donors].reverse());
    assert.deepEqual([...turned].map(([name, { category }]) => [name, [...donors].reverse()[category]]).sort(), [...found].map(([name, { category }]) => [name, donors[category]]).sort());
  }
});

test('the column that names the donors is the one most nearly the same names, not the one that finds most', () => {
  const clusters = Array.from({ length: 40 }, (_, at) => String(at));
  const patients = Array.from({ length: 13 }, (_, at) => String(at + 1));
  const rows = Array.from({ length: 14 }, (_, at) => [String(50 + at), String(at + 1)]);
  const [best] = columnsNaming(rows, [{ key: 'leiden', categories: clusters }, { key: 'donor_id', categories: patients }]);
  assert.deepEqual([best.column, best.field, best.found], [1, 'donor_id', 13]);
  // Two that fit alike: the first field, which the caller puts first.
  assert.equal(columnsNaming([['A', '1'], ['B', '2']], [{ key: 'donor', categories: ['A', 'B'] }, { key: 'batch', categories: ['A', 'B'] }])[0].field, 'donor');
  assert.deepEqual(columnsNaming([['A', '1']], [{ key: 'donor', categories: ['x'] }]), []);
  // A sex written row after row names no row, though a field has those very categories.
  assert.deepEqual(columnsNaming(Array.from({ length: 9 }, (_, at) => [`X${at}`, at % 2 ? 'F' : 'M']), [{ key: 'sex', categories: ['F', 'M'] }]), []);
  // A file nobody said is one of facts: a hospital's long list of patients is, a table of genes two of which are called as phases is not.
  const [patientsHere] = columnsNaming(Array.from({ length: 500 }, (_, at) => [`P${at}`]), [{ key: 'donor_id', categories: ['P3', 'P44', 'P600'] }]);
  assert.deepEqual([patientsHere.found, isLikelyOf(patientsHere, { ofDonors: true })], [2, true]);
  const [phases] = columnsNaming(Array.from({ length: 6 }, (_, at) => [`g${at}`]), [{ key: 'phase', categories: ['G1', 'S', 'G2'] }]);
  assert.deepEqual([phases.found, isLikelyOf(phases, { ofDonors: false })], [2, false]);
});

test('each donor gets its row; what is missing, unused, spelled otherwise or said twice is told', () => {
  const donors = ['c1_A', 'c1_B', 'P3', '4568', '6173'];
  const table = facts('Patient,Age,Sex,Visit\nC1 A,63,F,1\nc1_B,70,M,1\nP3,55,F,1\nP3,56,F,2\nP9,40,M,1\n,41,M,1\n', 0, donors);
  assert.equal(table.by, 'Patient');
  assert.deepEqual(table.names, [{ name: 'C1 A', spelled: true, used: true }, { name: 'c1_B', spelled: false, used: true }, { name: 'P3', spelled: false, used: true }, null, null]);
  assert.deepEqual([table.unused, table.unnamed], [['P9'], 1]);
  // P3 has two ages, and neither the first nor the last is right; it has one sex.
  assert.deepEqual([columnOf(table, 'Age').differ, columnOf(table, 'Age').texts], [new Map([[2, ['55', '56']]]), ['63', '70', null, null, null]]);
  assert.deepEqual(columnOf(table, 'Visit').differ, new Map([[2, ['1', '2']]]));
  assert.deepEqual([columnOf(table, 'Sex').differ, columnOf(table, 'Sex').texts], [new Map(), ['F', 'M', 'F', null, null]]);
  // A name let go is of no donor, and still told, so that it can be taken again.
  const without = facts('Patient,Age\nC1 A,63\nc1_B,70\n', 0, donors, { letGo: new Set(['C1 A']) });
  assert.deepEqual([without.names[0], without.unused, columnOf(without, 'Age').texts[0]], [{ name: 'C1 A', spelled: true, used: false }, ['C1 A'], null]);
  // The same said twice is said once, "63" and "63.0" too; a blank says nothing.
  const twice = columnOf(facts('id;age\nP3;63\nP3;63.0\nP3;\n4568;70\n', 0, donors), 'age');
  assert.deepEqual([twice.differ, twice.texts[2], twice.texts[3]], [new Map(), '63', '70']);
});

test('a missing value is none, never a category: empty, NA, and a failed formula of a spreadsheet', () => {
  const table = facts('id\tsex\nA\tNA\nB\t\nC\t#N/A\nD\tn/a\nE\tF\n', 0, ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(columnOf(table, 'sex').texts, [null, null, null, null, 'F']);
});

test('a column of numbers with a few words is numbers, the words without one; numbers that name are words', () => {
  const read = (values, separator = ',') => {
    const { kind, numbers } = readColumn(values, separator);
    return [kind, numbers];
  };
  assert.deepEqual(read(['63', '70', '>89', 'Adult', '55']), ['continuous', [63, 70, NaN, NaN, 55]]);
  assert.deepEqual(read(['mild', 'severe', '3'])[0], 'categorical');
  assert.deepEqual(read(['63 y', '70 y', '1 y']), ['continuous', [63, 70, 1]]);
  assert.deepEqual(read(['P1', 'P2', 'P3']), ['categorical', [1, 2, 3]], 'a name with a number in it: numbers only when a person says so');
  assert.deepEqual(read(['007', '012']), ['categorical', [7, 12]]);
  assert.deepEqual(read(['457123451', '457123452']), ['categorical', null], 'longer than a value of the cells holds');
  assert.deepEqual(read(['male', 'female']), ['categorical', null]);
});

test('a number that could be read two ways is read as the column or the table settles it, and is told; where nothing does, only a person can', () => {
  const read = (values, separator = '\t', chosen = null) => {
    const { numbers, twoWays, decimal } = readColumn(values, separator, chosen);
    return [twoWays !== null && decimal === null ? 'asks' : numbers, twoWays];
  };
  // The other numbers of the column show the mark, whatever parts the fields.
  for (const separator of ['\t', ',', ';', '']) {
    assert.deepEqual(read(['1,5', '1,234', '70'], separator), [[1.5, 1.234, 70], '1,234']);
    assert.deepEqual(read(['63,5', '1.250', '70'], separator), [[63.5, 1250, 70], '1.250']);
    assert.deepEqual(read(['2.5', '1,234', '70'], separator), [[2.5, 1234, 70], '1,234']);
    assert.deepEqual(read(['1,234.5', '1,234'], separator), [[1234.5, 1234], '1,234']);
    assert.deepEqual(read(['1.234,5', '1.234'], separator), [[1234.5, 1234], '1.234']);
    assert.deepEqual(read(['12,345,678', '1,234'], separator), [[12345678, 1234], '1,234']);
    // Two marks, each before decimals: what is clear is read, what is not is asked.
    assert.deepEqual(read(['1,5', '2.5'], separator), [[1.5, 2.5], null]);
    assert.deepEqual(read(['1,5', '2.5', '1,234'], separator), ['asks', '1,234']);
    assert.deepEqual(read(['1,234', '1.234'], separator), ['asks', '1,234']);
    // Points beside decimals with a point are the usual writing: nothing to tell.
    assert.deepEqual(read(['0.512', '1.234'], separator), [[0.512, 1.234], null]);
  }
  // Nothing in the column shows it: the table's separator, where it does.
  assert.deepEqual(read(['1,250', '70'], ';'), [[1.25, 70], '1,250']);
  for (const separator of ['\t', ',', '']) assert.deepEqual(read(['1,250', '70'], separator), ['asks', '1,250']);
  for (const separator of [',', '']) assert.deepEqual(read(['1.250', '70'], separator), [[1.25, 70], '1.250']);
  for (const separator of ['\t', ';']) assert.deepEqual(read(['1.250', '70'], separator), ['asks', '1.250']);
  // Every value of three digits after its comma: a table pasted from a spreadsheet (tabs) or parted by commas asks, and semicolons settle it.
  const thousands = ['1,234', '2,500', '12,125'];
  for (const separator of ['\t', ',', '']) assert.deepEqual(read(thousands, separator), ['asks', '1,234']);
  assert.deepEqual(read(thousands, ';'), [[1.234, 2.5, 12.125], '1,234']);
  assert.deepEqual([read(thousands, '\t', '.'), read(thousands, '\t', ',')], [[[1234, 2500, 12125], '1,234'], [[1.234, 2.5, 12.125], '1,234']]);
  const pasted = tableOfText('Patient\tCells\nP1\t1,234\nP2\t2,500\nP3\t12,125\n');
  assert.deepEqual(read(pasted.rows.slice(1).map(row => row[1]), pasted.separator), ['asks', '1,234']);
  // What the person says holds against all of it, for what is open only.
  assert.deepEqual(read(['1,5', '1,234', '1.234'], ';', '.'), [[1.5, 1234, 1.234], '1,234']);
  assert.deepEqual(read(['2.5', '1,234', '1.234'], ',', ','), [[2.5, 1.234, 1234], '1,234']);
  // No number at all, and none parted by threes.
  assert.deepEqual(['1,23,456', '1,2345', '1.234.56', '0,125', '−1,250.5'].map(text => numberOfText(text, { decimal: '.' })), [NaN, 1.2345, NaN, 0.125, -1250.5]);
});

test('a table is read as a spreadsheet copies or saves it', () => {
  const rows = text => tableOfText(text).rows;
  assert.deepEqual(rows('Patient\tAge\r\nP1\t63\r\n'), [['Patient', 'Age'], ['P1', '63']]);
  assert.deepEqual(rows('Patient;Age, years\nP1;63,5\nP2;70,1\n'), [['Patient', 'Age, years'], ['P1', '63,5'], ['P2', '70,1']]);
  assert.deepEqual(rows('sep=;\nPatient;Age\nP1;63\n'), [['Patient', 'Age'], ['P1', '63']]);
  assert.deepEqual(rows('\uFEFFPatient,Note\n"Smith, J","said ""no""\nand left"\n'), [['Patient', 'Note'], ['Smith, J', 'said "no"\nand left']]);
  // A title over the header, empty rows, and empty columns at the end.
  assert.deepEqual(rows('Patients of 2021,,,\n,,,\nPatient,Age,,\nP1,63,,\n,,,\n'), [['Patient', 'Age'], ['P1', '63']]);
  assert.deepEqual(rows('Patient,Age\nP1\nP2,70\n'), [['Patient', 'Age'], ['P1', ''], ['P2', '70']]);
  assert.deepEqual(rows('only one column\nP1\n'), []);
  assert.deepEqual(rows(''), []);
  // Without a header the first row is a donor's; a column without a name, and two of one name, are told apart.
  assert.deepEqual(facts('P1,63\nP2,70\n', 0, ['P1', 'P2']).columns.map(({ name, texts }) => [name, texts]), [['Column 2', ['63', '70']]]);
  assert.deepEqual(facts('id,Age,Age,\nP1,63,64,x\n', 0, ['P1']).columns.map(({ name }) => name), ['Age', 'Age (2)', 'Column 4']);
  // As files hold it: UTF-8, UTF-16 with its mark, and the code page of Western Europe.
  assert.equal(textOfBytes(new TextEncoder().encode('Müller')), 'Müller');
  assert.equal(textOfBytes(Uint8Array.of(0xff, 0xfe, 0x4d, 0, 0xfc, 0)), 'Mü');
  assert.equal(textOfBytes(Uint8Array.of(0x4d, 0xfc)), 'Mü');
});

test('the number in a label is read in one wording only: another unit is another wording', () => {
  const read = labels => {
    const [most] = numberWordings(labels);
    return most === undefined ? null : [most.wording, most.labels, numbersInWording(labels, most.wording)];
  };
  assert.deepEqual(read(['82-year-old stage', '9-year-old stage', '80 year-old and over stage']), ['#-year-old stage', 2, [82, 9, NaN]]);
  assert.deepEqual(read(['22-week-old stage', '8-month-old stage', '7-week-old stage']), ['#-week-old stage', 2, [22, NaN, 7]]);
  assert.deepEqual(read(['9th week post-fertilization stage', '21st week post-fertilization stage', 'Carnegie stage 13']), ['#th week post-fertilization stage', 2, [9, 21, NaN]]);
  assert.deepEqual(read(['1 day', '3 days', '7 days', 'control']), ['# days', 3, [1, 3, 7, NaN]]);
  assert.deepEqual(read(['10h', '90m', '4h']), ['#h', 2, [10, NaN, 4]]);
  assert.deepEqual(read(['5 ms', '5 m', '6 m']), ['# m', 2, [NaN, 5, 6]]);
  assert.deepEqual(read(['day -3', 'day 0', 'day 14']), ['day #', 3, [-3, 0, 14]]);
  assert.deepEqual(read(['donor-3', 'donor-12']), ['donor-#', 2, [3, 12]]);
  assert.deepEqual(read(['E8.5', 'E9.5']), ['E#', 2, [8.5, 9.5]]);
  assert.deepEqual(read(['12', '7,5', '1,250', 'Adult']), ['#', 2, [12, 7.5, NaN, NaN]]);
  assert.deepEqual(read(['Sample #3', 'Sample #4']), ['Sample ##', 2, [3, 4]]);
  // One number in all, a range, a version, a decade in words: none.
  for (const labels of [['batch 1', 'batch 1 '], ['10-20 y', '20-30 y'], ['1.2.3', '1.2.4'], ['fifth decade stage', 'sixth decade stage'], ['B cell', 'T cell']]) assert.equal(read(labels), null, labels.join());
  assert.deepEqual(['0x10', '1,2,3', '12a', '', '1,250', '1.234,5'].map(text => numberOfText(text)), [NaN, NaN, NaN, NaN, NaN, 1234.5]);
});

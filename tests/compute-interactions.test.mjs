/**
 * What a table of ligand-receptor interactions says
 * (`app/compute/interactions.js`), and its one reading on a page
 * (`interaction-reads.js`), as an agent asks it (`compute.interactions`).
 *
 * - The rows by each ranking, and what passes a filter, are those a plain
 *   sort and a plain filter of the same rows give, with equal values, values
 *   that are no number and complexes among them.
 * - A gene is found in a complex by its whole name, whatever the genes of
 *   the complex are called.
 * - The read answers the stored table's own numbers, by what its cell types
 *   are called now; it refuses, saying what there is, a result that holds
 *   none, a cell type it does not have and a result whose values are not in
 *   this browser.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { RANKINGS, countsByTypes, interactionTable, listedColumns, listedRow, orderOf, pairsListed, rowsPassing } from '../assets/js/app/compute/interactions.js';
import { listNames, plainSentence } from '../assets/js/app/actions/targets/names.js';
import { specOfRead } from '../assets/js/data/kept/computed-format.js';
import { openFieldsPage, readElement } from './helpers/compute-page.mjs';
import { INTERACTION_LIST, fieldsDataset } from './helpers/method-runs.mjs';
import { madeInteractions } from './helpers/interactions.mjs';

const range = count => Array.from({ length: count }, (_, at) => at);

test('the rows of each ranking are a plain sort\'s, equal ones in the order they have and a value that is no number last', () => {
  const { spec, rows, names } = madeInteractions();
  const table = interactionTable(spec, names);
  for (const [rankBy, { column, small }] of Object.entries(RANKINGS)) {
    const key = row => (Number.isNaN(rows[row][column]) ? Infinity : small ? rows[row][column] : -rows[row][column]);
    const expected = range(rows.length).sort((a, b) => (key(a) === key(b) ? a - b : key(a) - key(b)));
    assert.deepEqual([...orderOf(table, rankBy)], expected, rankBy);
  }
  assert.ok(rows.some(row => Number.isNaN(row.specificity_rank)) && new Set(rows.map(row => row.lr_means)).size < rows.length, 'the made rows hold both');
});

test('what passes is what a plain filter keeps, by types, genes and ranks, and the counts of two types are its counts', () => {
  const { spec, rows, names } = madeInteractions();
  const table = interactionTable(spec, names);
  assert.deepEqual(table.types, names.filter(name => rows.some(row => row.source === name || row.target === name)), 'a type with no row is none of its types');
  const parts = text => text.toLowerCase().split('_');
  const holds = (text, genes) => genes.some(gene => parts(text).includes(gene.toLowerCase()));
  const asked = [
    {}, { from: ['B'] }, { to: ['T', 'NK'] }, { from: ['B'], to: ['B'] }, { genes: ['l1'] }, { genes: ['R2', 'l3'] }, { ligands: ['L1'], receptors: ['R3'] },
    { maxSpecificity: 0.05 }, { maxMagnitude: 0.3, maxSpecificity: 0.5 }, { genes: ['none of them'] }, { maxSpecificity: 0 }, { from: [] },
  ];
  for (const filter of asked) {
    const passes = row => (filter.from === undefined || filter.from.includes(row.source)) && (filter.to === undefined || filter.to.includes(row.target)) &&
      (filter.genes === undefined || holds(row.ligand_complex, filter.genes) || holds(row.receptor_complex, filter.genes)) &&
      (filter.ligands === undefined || holds(row.ligand_complex, filter.ligands)) && (filter.receptors === undefined || holds(row.receptor_complex, filter.receptors)) &&
      (filter.maxSpecificity === undefined || row.specificity_rank <= filter.maxSpecificity) && (filter.maxMagnitude === undefined || row.magnitude_rank <= filter.maxMagnitude);
    const passing = rowsPassing(table, 'magnitude', filter);
    assert.deepEqual([...passing], range(rows.length).filter(row => passes(rows[row])), JSON.stringify(filter));
    const counts = countsByTypes(table, passing);
    for (const [from, source] of table.types.entries()) {
      for (const [to, target] of table.types.entries()) {
        assert.equal(counts[from * table.types.length + to], rows.filter(row => passes(row) && row.source === source && row.target === target).length);
      }
    }
    const pairs = pairsListed(table, passing);
    assert.equal(pairs.reduce((sum, { interactions }) => sum + interactions, 0), passing.length);
    assert.ok(pairs.every(({ interactions }, at) => interactions > 0 && (at === 0 || pairs[at - 1].interactions >= interactions)));
  }
});

test('a gene is found in a complex by its whole name, also one that holds the join', () => {
  const { spec, names } = madeInteractions();
  spec.table.columns.find(({ name }) => name === 'receptor_complex').texts = ['ITGA4_ITGB1', 'HLA_A_B2M', 'ITGB'];
  const table = interactionTable(spec, names);
  const found = gene => [...new Set(Array.from(rowsPassing(table, 'magnitude', { receptors: [gene] }), row => table.receptor.texts[table.receptor.codes[row]]))];
  assert.deepEqual(found('itgb1'), ['ITGA4_ITGB1']);
  assert.deepEqual(found('itgb'), ['ITGB']);
  assert.deepEqual(found('itga4_itgb1'), ['ITGA4_ITGB1']);
  assert.deepEqual(found('hla_a'), ['HLA_A_B2M'], 'a gene named with a join among the parts');
});

test('a table without shuffles has no p, and a number that is none is listed as null', () => {
  const { spec, names, rows } = madeInteractions({ shuffled: false });
  const table = interactionTable(spec, names);
  assert.ok(!listedColumns(table).includes('cellphone_pvals'));
  assert.ok(listedColumns(interactionTable(madeInteractions().spec, names)).includes('cellphone_pvals'));
  const row = rows.findIndex(each => Number.isNaN(each.specificity_rank));
  assert.equal(listedRow(table, row)[listedColumns(table).indexOf('specificity_rank')], null);
  const beside = listedColumns(interactionTable(madeInteractions().spec, names));
  assert.deepEqual([listedRow(table, 0, beside).length, listedRow(table, 0, beside)[beside.indexOf('cellphone_pvals')]], [beside.length, null], 'listed beside one that has a p, its own is empty');
});

const refusal = code => error => error.name === 'ActionRefused' && error.code === code;
const groupby = 'types';

test('an agent reads the stored rows by the types\' names now, filtered and counted, and is told what there is where it asks of what is not', async t => {
  const page = await openFieldsPage(t, { dataset: fieldsDataset() });
  await assert.rejects(page.act('compute.interactions'), refusal('no-interactions'));
  await page.act('compute.paga', { groups: groupby });
  await assert.rejects(page.act('compute.interactions', { result: 'uns/paga' }), refusal('result-without-interactions'));

  const { result, notes } = await page.act('compute.liana', { groupby, resource: INTERACTION_LIST, n_perms: 40 });
  const stored = specOfRead({ slot: 'uns', key: 'liana_res', role: 'pairs' }, await readElement(page, result, 'uns', 'liana_res'));
  const column = name => stored.table.columns.find(each => each.name === name);
  const every = await page.act('compute.interactions', { max_specificity_rank: null, top: 1e6 });
  assert.equal(every.result, 'uns/liana_res');
  assert.equal(every.interactions, column('magnitude_rank').values.length);
  assert.deepEqual([every.total_rows, every.passing, every.rows.length], [every.interactions, every.interactions, every.interactions]);
  assert.ok(every.interactions > 4, 'the planted cells give some');
  for (const name of ['magnitude_rank', 'specificity_rank', 'lr_means', 'cellphone_pvals', 'ligand_props']) {
    assert.deepEqual(every.rows.map(row => row[every.columns.indexOf(name)]), [...column(name).values], name);
  }
  assert.deepEqual(every.of, { fields: [groupby], pages: [] });
  assert.deepEqual([every.list, every.stale, every.stale_reasons], [`${INTERACTION_LIST.name}, your own file`, false, []]);
  for (const note of notes) assert.ok(every.notes.includes(note), 'what the run said to know is said again');

  const [first, second] = [every.rows[0], every.rows[1]];
  const paged = await page.act('compute.interactions', { max_specificity_rank: null, top: 1, offset: 1 });
  assert.deepEqual([paged.rows, paged.total_rows], [[second], every.interactions]);
  const from = await page.act('compute.interactions', { source: [first[0]], target: [first[1]], max_specificity_rank: null, top: 1e6 });
  assert.deepEqual(from.rows, every.rows.filter(row => row[0] === first[0] && row[1] === first[1]));
  const pairs = await page.act('compute.interactions', { show: 'pairs', max_specificity_rank: null, top: 1e6 });
  assert.deepEqual(pairs.columns, ['source', 'target', 'interactions']);
  assert.equal(pairs.rows.reduce((sum, row) => sum + row[2], 0), every.interactions);
  const none = await page.act('compute.interactions', { max_specificity_rank: 0 });
  assert.equal(none.passing, 0);
  assert.match(none.notes[0], /raise max_specificity_rank/);
  await assert.rejects(page.act('compute.interactions', { source: ['no such type'] }), { code: 'no-such-cell-type', message: `"no such type" is no cell type of "uns/liana_res"; its types are ${plainSentence(listNames(every.types))}.` });

  await page.act('category.rename', { field: { source: 'obs', key: groupby }, category: first[0], name: 'renamed since' });
  const renamed = await page.act('compute.interactions', { source: ['renamed since'], max_specificity_rank: null, top: 1e6 });
  assert.deepEqual(renamed.rows.map(row => row.slice(2)), every.rows.filter(row => row[0] === first[0]).map(row => row.slice(2)));
  await assert.rejects(page.act('compute.interactions', { source: [first[0]] }), refusal('no-such-cell-type'));
});

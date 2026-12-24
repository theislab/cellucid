/**
 * The order of the one table of results (`ui/components/result-table.js`):
 * what a person reads after pressing a heading. The rows made as one scrolls
 * and what a screen reader is told are the browser's
 * (`tests/browser/result-table.spec.mjs`). And that it stays the one table.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { rowsInOrder } from '../assets/js/app/ui/components/result-table.js';
import { sourceFiles } from './helpers/source-files.mjs';

const goOn = async () => true;
const number = { key: 'p', title: 'p', number: row => row.p };
const words = { key: 'name', title: 'Name', words: row => row.name };

test('what has no number stands last whichever way the table is sorted, and equal rows keep their order', () => {
  const rows = [['a', 3], ['b', NaN], ['c', 1], ['d', 3], ['e', -Infinity], ['f', NaN], ['g', Infinity]].map(([name, p]) => ({ name, p }));
  const read = ascending => rowsInOrder(rows, number, ascending, goOn).map(row => row.name).join('');
  assert.equal(read(true), 'ecadgbf');
  assert.equal(read(false), 'gadcebf');
  assert.equal(rows.map(row => row.name).join(''), 'abcdefg', 'the rows given stay as they are');
});

test('names are ordered as a person counts them', () => {
  const rows = ['Cluster 10', 'cluster 2', 'Cluster 2', 'B cell', 'Cluster 1'].map(name => ({ name }));
  assert.deepEqual(rowsInOrder(rows, words, true, goOn).map(row => row.name), ['B cell', 'Cluster 1', 'cluster 2', 'Cluster 2', 'Cluster 10']);
});

test('names past one slice come out in the same order, the page given its turn between, and stop when another order is asked', async () => {
  // Every name three times: equal names keep their order through the merges.
  const rows = Array.from({ length: 9001 }, (_, at) => ({ name: `G${(at * 7919) % 3001}`, at }));
  const compare = new Intl.Collator('en', { numeric: true }).compare;
  let turns = 0;
  for (const ascending of [true, false]) {
    const expected = rows.toSorted((a, b) => (ascending ? 1 : -1) * compare(a.name, b.name) || a.at - b.at);
    assert.deepEqual(await rowsInOrder(rows, words, ascending, async () => { turns += 1; return true; }), expected);
  }
  assert.ok(turns >= 10, `${turns} turns`);
  assert.equal(await rowsInOrder(rows, words, true, async () => false), null);
});

test('no other module makes a table: results are listed by this one, facts of a label and a value by a fact list', () => {
  const makers = sourceFiles('assets/js/app')
    .filter(file => /createElement\(\s*['"`]table['"`]|<table(?:\s+\w+=|>\s*<t)/.test(readFileSync(file.path, 'utf8')))
    .map(file => file.relative);
  // An agent's answer may hold a table of its own.
  assert.deepEqual(makers, ['agent/chat/markdown.js', 'ui/components/result-table.js']);
});

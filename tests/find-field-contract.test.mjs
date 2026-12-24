/**
 * The find field (`app/ui/find/`): what a query finds, in which order, and
 * that every word people use for something leads to something the page has.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ALSO_CALLED } from '../assets/js/words/also-called.js';
import { ACCORDION_SECTIONS } from '../assets/js/app/compute/rows.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { rowsOf } from '../assets/js/app/analysis/options/analysis-rows.js';
import { asksToFind } from '../assets/js/app/ui/find/find-field.js';
import { NO_GENES as NONE, comparable, rankFound } from '../assets/js/app/ui/find/find-ranking.js';
import { commonNamesIn, indexCommonNames } from '../assets/js/data/library/common-names.js';
import { rankGenesNamed } from '../assets/js/app/utils/gene-lookup.js';
import { parsePage } from './helpers/parsed-page.mjs';

const PAGE = parsePage(readFileSync(new URL('../index.html', import.meta.url), 'utf8'));
const ROWS = rowsOf(ACCORDION_SECTIONS);

const entry = (name, also = []) => ({ name: comparable(name), also: also.map(comparable), of: name });
const NO_GENES = { ...NONE, of: () => '' };
/** The genes as their own search finds and ranks them, by what people call them too (`commonNames`). */
function genesFor(names, query, commonNames = null) {
  const loweredKeys = names.map(name => name.toLowerCase());
  const { matches } = rankGenesNamed({ keys: names, loweredKeys, commonNames }, query);
  return { count: matches.length, name: at => loweredKeys[matches[at].position], called: at => matches[at].called, of: at => names[matches[at].position] };
}
const CATALOG = [
  ...ROWS.map(({ id, title }) => entry(title, ALSO_CALLED[`row:${id}`])),
  ...METHODS.map(({ id, title }) => entry(title, ALSO_CALLED[`method:${id}`])),
];
const first = (query, entries = CATALOG) => rankFound(entries, NO_GENES, query)[0];

test('what people call something leads to what the page has, and no word repeats the name', () => {
  const names = new Map([...ROWS.map(row => [`row:${row.id}`, row.title]), ...METHODS.map(method => [`method:${method.id}`, method.title])]);
  for (const [key, words] of Object.entries(ALSO_CALLED)) {
    if (key.startsWith('#')) assert.notEqual(PAGE.getElementById(key.slice(1)), null, `${key} is in the page`);
    else assert.ok(names.has(key), `${key} is an analysis, a row or a method`);
    assert.equal(new Set(words).size, words.length, `${key} says each word once`);
    for (const word of words) assert.notEqual(comparable(word), comparable(names.get(key) ?? ''), `${key}: ${word}`);
  }
});

test('an analysis is found by its name, by a word of it, by its words in any order and by what people call it', () => {
  assert.equal(first('Differential expression'), 'Differential expression');
  assert.equal(first('volcano'), 'Differential expression');
  assert.equal(first('gene marker'), 'Marker genes');
  assert.equal(first('proportions'), 'Composition');
  assert.equal(first('umap'), 'UMAP');
  assert.equal(first('TSNE'), 't-SNE');
  assert.equal(first('doublet'), 'doublets');
  for (const word of ['harmony', 'BBKNN', 'combat']) assert.equal(first(word).toLowerCase(), word.toLowerCase());
  assert.deepEqual(rankFound(CATALOG, NO_GENES, 'batch correction').slice(0, 4).sort(), ['BBKNN', 'ComBat', 'Harmony', 'Integration']);
  assert.deepEqual(rankFound(CATALOG, NO_GENES, 'zzz'), []);
});

test('the nearest name comes first, whatever it names, and of equal names the dataset\'s own', () => {
  const genes = ['CD3E', 'CD300A', 'LEIDENIN', 'TNF', 'C1QTNF1', 'TNFAIP3'];
  const entries = [entry('leiden'), entry('cell_type'), entry('Leiden'), entry('Cell type prediction'), entry('Log color scale')];
  const found = query => rankFound(entries, genesFor(genes, query), query);
  assert.deepEqual(found('leiden'), ['leiden', 'Leiden', 'LEIDENIN']);
  assert.deepEqual(found('cell type'), ['cell_type', 'Cell type prediction']);
  assert.deepEqual(found('scale'), ['Log color scale']);
  // The genes stand in the order of their own search.
  assert.deepEqual(found('tnf'), ['TNF', 'TNFAIP3', 'C1QTNF1']);
  assert.deepEqual(found('cd3'), ['CD3E', 'CD300A']);
});

test('a gene found by a common name stands as its own search has it: before the genes a little like it, after what else is called so', async () => {
  const names = ['CD207', 'CD20-1', 'MS4A1', 'CD8A', 'DEGS1'];
  const known = commonNamesIn(await indexCommonNames({
    symbols: ['MS4A1', 'CD8A', 'DEGS1'], names: ['membrane spanning 4-domains A1', 'CD8 subunit alpha', 'delta 4-desaturase'], aliases: [['CD20'], ['CD8'], ['DEG', 'CD200X']],
  }), { names }, null);
  const found = (query, entries = []) => rankFound(entries, genesFor(names, query, known), query);
  assert.deepEqual(found('cd20'), ['MS4A1', 'CD20-1', 'CD207', 'DEGS1']);
  assert.equal(found('deg', CATALOG)[0], 'Differential expression');
  assert.deepEqual(found('cd8', [entry('cd8_score')]), ['cd8_score', 'CD8A']);
});

test('Ctrl+K asks for it, ⌘K on a Mac, where Ctrl+K edits text; no other chord does', () => {
  const press = (key, held = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...held });
  assert.equal(asksToFind(press('k', { ctrlKey: true }), false), true);
  assert.equal(asksToFind(press('K', { ctrlKey: true }), false), true);
  assert.equal(asksToFind(press('k', { metaKey: true }), true), true);
  for (const [held, apple] of [[{}, false], [{ metaKey: true }, false], [{ ctrlKey: true }, true], [{ ctrlKey: true, shiftKey: true }, false], [{ ctrlKey: true, altKey: true }, false]]) {
    assert.equal(asksToFind(press('k', held), apple), false, JSON.stringify([held, apple]));
  }
});

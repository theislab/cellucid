/**
 * A search box whose Enter takes the first match lists the match the reader
 * most likely meant first (`app/utils/text-match.js`): the name itself, then
 * names whose first word it is, then names starting with the query, then names containing it, the shorter name
 * first in each and names of one length in list order. A gene search taking the first substring match in file order would
 * color `TNF` + Enter by whichever of `C1QTNF1`, `TNFAIP3` or `TNF` came
 * first in the file. Each search box is driven as a person types in it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { rankedMatchIndices } from '../assets/js/app/utils/text-match.js';
import { createGeneIndex } from '../assets/js/app/analysis/shared/gene-sets.js';
import { createGeneExpressionSelector } from '../assets/js/app/analysis/ui/components/selectors.js';
import { createGeneSetEditor } from '../assets/js/app/analysis/ui/components/gene-set-editor.js';
import { createFakeDocument, exportedGenes, mountGeneSelector, search } from './helpers/gene-selector-harness.mjs';

test('the name itself first, then names whose first word it is, then prefixes, then substrings, the shorter first, one length in list order', () => {
  const keys = ['c1qtnf1', 'tnfaip3', 'litaf', 'tnf', 'tnfrsf1a', 'atnf'];
  assert.deepEqual(rankedMatchIndices(keys, 'tnf').map(index => keys[index]), [
    'tnf', 'tnfaip3', 'tnfrsf1a', 'atnf', 'c1qtnf1',
  ]);
  const cd = ['cd300a', 'cd38', 'cd3g', 'cd33', 'cd3d', 'cd3e', 'cd3eap'];
  assert.deepEqual(rankedMatchIndices(cd, 'cd3').map(index => cd[index]), ['cd38', 'cd3g', 'cd33', 'cd3d', 'cd3e', 'cd300a', 'cd3eap']);
  // An antibody's name with its label after it, before the genes that go on with other letters.
  const proteins = ['cd36', 'cd3e', 'cd34_totalseqb', 'cd3_totalseqb', 'cd3-1', 'acd3'];
  assert.deepEqual(rankedMatchIndices(proteins, 'cd3').map(index => proteins[index]), ['cd3-1', 'cd3_totalseqb', 'cd36', 'cd3e', 'cd34_totalseqb', 'acd3']);
  assert.deepEqual(rankedMatchIndices(keys, 'zz'), []);
});

test('the gene index keeps the names in file order with their lower case', () => {
  const index = createGeneIndex(['CD3E', 'Cd3e', 'MS4A1']);
  assert.deepEqual(index.names, ['CD3E', 'Cd3e', 'MS4A1']);
  assert.deepEqual(index.lowered, ['cd3e', 'cd3e', 'ms4a1']);
});

// The genes in file order, the name itself last among those holding the query.
const FILE_ORDER = ['C1QTNF1', 'TNFAIP3', 'LITAF', 'TNF', 'TNFRSF1A', 'ATNF'];
const RANKED = ['TNF', 'TNFAIP3', 'TNFRSF1A', 'ATNF', 'C1QTNF1'];

test('every gene search box lists the name itself first, then prefixes, then substrings, and Enter takes the first', async t => {
  // The sidebar's gene search.
  const listed = list => list.children.filter(child => child.classList.contains('dropdown-item')).map(item => item.textContent);
  const sidebar = mountGeneSelector(exportedGenes(...FILE_ORDER)).dom;
  search(sidebar, 'tnf');
  assert.deepEqual(listed(sidebar.geneDropdown), RANKED, 'the sidebar gene search');

  const previous = globalThis.document;
  globalThis.document = createFakeDocument();
  t.after(() => { globalThis.document = previous; });
  const type = (input, text) => {
    input.dispatch('focus');
    input.value = text;
    input.dispatch('input');
  };
  const enter = input => input.dispatch('keydown', { key: 'Enter', preventDefault() {} });

  // An analysis's gene picker: None, then the matches.
  const chosen = [];
  const picker = createGeneExpressionSelector({ genes: FILE_ORDER.map(key => ({ key })), onChange: gene => chosen.push(gene), label: '' });
  const [input, dropdown] = picker.root.children[0].children;
  type(input, 'tnf');
  assert.deepEqual(listed(dropdown), ['None', ...RANKED], 'the analysis gene picker');
  enter(input);
  assert.deepEqual(chosen, ['TNF']);

  // A gene set's box: Enter adds the first match.
  const sets = [];
  const editor = createGeneSetEditor({ value: [{ name: 'Set 1', genes: [] }], getGenes: () => FILE_ORDER, onChange: value => sets.push(value) });
  t.after(() => editor.destroy());
  const box = editor.root.querySelector('.gene-set-input').children[0];
  const suggestions = editor.root.querySelector('.gene-set-input').children[1];
  type(box, 'tnf');
  assert.deepEqual(listed(suggestions), RANKED, 'a gene set\'s suggestions');
  enter(box);
  assert.deepEqual(sets.at(-1)[0].genes, ['TNF']);
});

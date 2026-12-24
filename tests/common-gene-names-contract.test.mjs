/**
 * A gene is found by the names people use for it, `CD20` for MS4A1
 * (`data/library/common-names.js`), wherever a gene is typed, pasted or named
 * by an agent or a notebook, over the small library of `fixtures/library/`:
 *
 * - a gene's own name comes first, a name of several genes is told as all of
 *   them and never guessed, one whose gene the data lack finds no other;
 * - nothing is downloaded before a name is given that no gene has;
 * - what is run and recorded names the gene as the data do.
 *
 * Without it a search for CD20 colors by CD207, a list of markers loses the
 * half that is written as in papers, and a result depends on a table of names
 * that another year's library may change.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createGeneNamer } from '../assets/js/app/actions/genes-named.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { bindTypedGenes } from '../assets/js/app/analysis/ui/components/typed-genes.js';
import { createGeneSetEditor } from '../assets/js/app/analysis/ui/components/gene-set-editor.js';
import { createGeneExpressionSelector } from '../assets/js/app/analysis/ui/components/selectors.js';
import { createDatasetReads } from '../assets/js/app/reads/dataset.js';
import { commonNamesIn, indexCommonNames } from '../assets/js/data/library/common-names.js';
import { readCommonNames } from '../assets/js/data/library/dataset-common-names.js';
import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { schemaProblem } from '../assets/js/app/actions/schema.js';
import { rankGenesNamed, resolveTypedGene } from '../assets/js/app/utils/gene-lookup.js';
import { createFakeDocument, exportedGenes, mountGeneSelector, search } from './helpers/gene-selector-harness.mjs';
import { librarySite } from './helpers/library-site.mjs';
import { until } from './helpers/until.mjs';

/** The genes of the data in the tests that read the library: CD207 is what a search for CD20 finds by letters alone. */
const GENES = ['ACTB', 'CD207', 'CD3E', 'CD8A', 'IL2RA', 'ISG20', 'MS4A1'];
const ALIASES = 'gene-aliases-human/1/gene-aliases-human.tsv.gz';
const lower = keys => keys.map(key => key.toLowerCase());
const stateOf = (names = GENES) => ({
  pointCount: 1, cellIdentity: { nObs: 1 }, areGenesPending: () => false, findGeneNamesChoice: async () => null,
  varData: { fields: names.map((key, gene) => ({ key, kind: 'continuous', path: `var/${gene}` })), geneNames: { source: null, filledFromIndex: 0, renamed: [], ids: null } },
});

/** The page's document of a library site, which can make elements too; the site takes it away with itself. */
function drawnDocument() {
  Object.assign(globalThis.document, createFakeDocument());
}

/** Common names of the rows `[symbol, full name, other names]`, among the genes `names`. */
const namesOf = async (rows, names, table = null) => commonNamesIn(await indexCommonNames({
  symbols: rows.map(([symbol]) => symbol), names: rows.map(([, name]) => name), aliases: rows.map(([, , ...others]) => others),
}), { names }, table);

const ROWS = [
  ['PDCD1', 'programmed cell death 1', 'PD-1', 'PD1', 'CD279'], ['SNCA', 'synuclein alpha', 'PD1', 'NACP'], ['SPATA2', 'spermatogenesis associated 2', 'PD1'],
  ['CD207', 'CD207 molecule', 'Langerin'], ['MS4A1', 'membrane spanning 4-domains A1', 'CD20', 'B1'], ['TNF', 'tumor necrosis factor', 'TNF-alpha', 'TNFA'],
  ['IFNG', 'interferon gamma', 'IFG'], ['VIM', 'vimentin'], ['TENT5C', 'terminal nucleotidyltransferase 5C', 'FAM46C'],
];

test('a common name is its gene\'s however it is written, all genes of one of several are told, and data named years ago are found by today\'s symbol', async () => {
  const names = await namesOf(ROWS, ['CD207', 'FAM46C', 'IFNG', 'MS4A1', 'PDCD1', 'SNCA', 'TNF', 'VIM']);
  const genes = typed => names.called(typed).map(({ gene, symbol }) => gene ?? `(${symbol})`);
  for (const [typed, gene] of [
    ['PD-1', 'PDCD1'], ['pd-1', 'PDCD1'], ['cd279', 'PDCD1'], ['CD20', 'MS4A1'], ['CD 20', 'MS4A1'], ['TNF-α', 'TNF'], ['IFN-gamma', 'IFNG'], ['Vimentin', 'VIM'], ['TENT5C', 'FAM46C'],
  ]) assert.deepEqual(genes(typed), [gene], typed);
  assert.deepEqual(genes('PD1'), ['PDCD1', 'SNCA', '(SPATA2)'], 'every gene it is a name of, those the data lack too');
  assert.deepEqual(genes('NOTAGENE'), []);
});

test('a search lists the gene\'s own name first, then a common name\'s gene, then what holds the letters; Enter takes none where it is not clear', async () => {
  const listed = async (keys, query, features = []) => {
    const { matches, chosen, meant } = rankGenesNamed({ keys, loweredKeys: lower(keys), features, commonNames: await namesOf(ROWS, keys) }, query);
    const shown = [...keys, ...features.map(({ name }) => name)];
    return [matches.map(({ position, called }) => (called === null ? shown[position] : `${shown[position]} (${called.said})`)), chosen, meant.map(({ symbol }) => symbol)];
  };
  assert.deepEqual(await listed(['CD207', 'MS4A1'], 'CD20'), [['MS4A1 (CD20)', 'CD207'], 0, []]);
  assert.deepEqual(await listed(['CD20', 'MS4A1'], 'CD20'), [['CD20', 'MS4A1 (CD20)'], 0, []], 'a gene named so is first');
  const protein = [{ name: 'prot:CD20', feature: 'CD20', modality: 'prot' }];
  assert.deepEqual(await listed(['CD207', 'MS4A1'], 'cd20', protein), [['prot:CD20', 'MS4A1 (CD20)', 'CD207'], 0, []], 'and so is a protein');
  assert.deepEqual(await listed(['CD207', 'MS4A1'], 'prot:CD2', protein), [['prot:CD20'], 0, []], 'in the proteins alone, no gene goes by it');
  assert.deepEqual(await listed(['CD207'], 'CD20'), [['CD207'], null, ['MS4A1']], 'the gene meant is not here: another is not taken for it');
  assert.deepEqual(await listed(['VIM'], 'CD20'), [[], null, ['MS4A1']], 'nor does it look like a name nothing knows');
  assert.deepEqual(await listed(['PDCD1', 'SNCA'], 'PD1'), [['PDCD1 (PD1)', 'SNCA (PD1)'], null, ['PDCD1', 'SNCA', 'SPATA2']]);
  const keys = ['CD207', 'SNCA'];
  const box = { keys, loweredKeys: lower(keys), commonNames: await namesOf(ROWS, keys), pending: false, failure: null };
  assert.deepEqual(['CD20', 'PD1', 'PD-1', 'cd207', 'NOTAGENE'].map(typed => resolveTypedGene(typed, box).kind), ['absent', 'several', 'absent', 'match', 'absent']);
});

test('the sidebar\'s search reads the names once one is typed that no gene has, keeps the gene moved to, and says what the name is of', async t => {
  const site = librarySite(t);
  const { dom, api } = mountGeneSelector(exportedGenes(...GENES), { state: { varData: stateOf().varData } });
  t.after(() => api.destroy());
  const listed = () => dom.geneDropdown.children.filter(child => child.classList.contains('dropdown-item')).map(item => item.readText());
  // How long the typing rests before the names are asked for is the subject here: it runs on the test's virtual clock.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  search(dom, 'CD3');
  search(dom, 'cd3e');
  t.mock.timers.tick(1000);
  t.mock.timers.reset();
  assert.deepEqual(site.files, [], 'a gene named so asks for nothing');
  search(dom, 'CD20');
  assert.deepEqual(listed(), ['CD207'], 'until they are read, by its letters');
  dom.geneSearch.dispatch('keydown', { key: 'ArrowDown', preventDefault() {} });
  await until(() => listed().length === 2, 'the names read');
  assert.deepEqual([listed(), site.files], [['MS4A1 CD20', 'CD207'], [ALIASES]]);
  assert.equal(dom.geneDropdown.querySelector('.active').readText(), 'CD207', 'the gene the person moved to');
  search(dom, 'CD25');
  assert.deepEqual(listed(), ['IL2RA CD25', 'ISG20 CD25']);
  assert.match(dom.geneDropdown.querySelector('.dropdown-note').readText(), /IL2RA and ISG20/);
  assert.equal(site.files.length, 1, 'read once');
});

test('an analysis\'s gene picker and its lists take a common name as its gene, and leave one of several genes to the person', async t => {
  librarySite(t);
  drawnDocument();
  const chosen = [];
  const picker = createGeneExpressionSelector({ genes: GENES.map(key => ({ key })), onChange: gene => chosen.push(gene), label: '', readNames: readCommonNames });
  const [input, dropdown] = picker.root.children[0].children;
  input.dispatch('focus');
  input.value = 'CD20';
  input.dispatch('input');
  await until(() => dropdown.children.filter(child => child.classList.contains('dropdown-item')).length === 3, 'None, MS4A1 and CD207');
  input.dispatch('keydown', { key: 'Enter', preventDefault() {} });
  assert.deepEqual(chosen, ['MS4A1']);

  const sets = [];
  const editor = createGeneSetEditor({ value: [{ name: 'Set 1', genes: [] }], getGenes: () => GENES, onChange: value => sets.push(value), readNames: readCommonNames });
  t.after(() => editor.destroy());
  const box = editor.root.querySelector('.gene-set-input').children[0];
  box.dispatch('focus');
  box.value = 'CD20, CD3E, CD25, CD8';
  box.dispatch('input');
  box.dispatch('keydown', { key: 'Enter', preventDefault() {} });
  await until(() => sets.at(-1)?.[0].genes.includes('MS4A1'), 'the list by the genes\' own names');
  assert.deepEqual(sets.at(-1)[0].genes, ['MS4A1', 'CD3E', 'CD25', 'CD8A']);
  // A gene typed again, by its name or another, adds nothing: not the next gene named a little like it.
  for (const again of ['CD20', 'cd3e', 'CD8']) {
    const field = editor.root.querySelector('.gene-set-input').children[0];
    field.dispatch('focus');
    field.value = again;
    field.dispatch('input');
    field.dispatch('keydown', { key: 'Enter', preventDefault() {} });
    assert.deepEqual([sets.at(-1)[0].genes, field.value], [['MS4A1', 'CD3E', 'CD25', 'CD8A'], ''], again);
  }
});

test('a list of genes typed as one text is taken by the genes\' own names, and says what it understood', async t => {
  librarySite(t);
  drawnDocument();
  const input = globalThis.document.createElement('input');
  const taken = [];
  const over = new AbortController();
  t.after(() => over.abort());
  const line = bindTypedGenes({ input, genes: () => ({ names: GENES }), read: readCommonNames, take: text => taken.push(text), signal: over.signal });
  input.dispatch('focus');
  input.value = ' cd3e, MS4A1 ';
  input.dispatch('change');
  await until(() => taken.length > 0, 'the text taken');
  assert.deepEqual(taken, ['cd3e, MS4A1'], 'the genes\' own names stay as they are written');
  input.value = 'CD20, CD25, NOTAGENE';
  input.dispatch('change');
  await until(() => taken.at(-1).startsWith('MS4A1'), 'the names read');
  assert.deepEqual([taken.at(-1), input.value], ['MS4A1, CD25, NOTAGENE', 'MS4A1, CD25, NOTAGENE']);
  assert.match(line.textContent, /CD20 is MS4A1\..*CD25.*IL2RA and ISG20/);
});

test('an agent\'s and a notebook\'s action runs and is recorded with the genes\' own names, says what it understood, and is refused where one gene is wanted and several are meant', async t => {
  librarySite(t);
  let asked = 0;
  const read = (...of) => { asked++; return readCommonNames(...of); };
  const dispatcher = createActionDispatcher({ catalog: getActionCatalog() });
  const ran = [];
  for (const type of ['color.by', 'gene-set.save']) dispatcher.provide(type, params => { ran.push(params); return { done: type }; });
  dispatcher.setNamer(createGeneNamer({ state: stateOf(), read }));
  const agent = { origin: 'agent', agent: 'Claude' };
  const color = (key, meta) => dispatcher.dispatch('color.by', { field: { source: 'var', key } }, meta);

  assert.equal((await color('CD3E', agent)).said, undefined);
  assert.equal(asked, 0, 'a gene of the data asks for nothing');
  const named = await color('CD20', agent);
  assert.deepEqual([ran.at(-1).field.key, named.outcome, named.said.map(plainSentence)], ['MS4A1', { done: 'color.by' }, ['"CD20" is "MS4A1" in this dataset.']]);
  const list = await dispatcher.dispatch('gene-set.save', { name: 'Mine', genes: ['CD20', 'CD3E', 'CD25', 'NOTAGENE'] }, { origin: 'host', host: 'python' });
  assert.deepEqual(ran.at(-1).genes, ['MS4A1', 'CD3E', 'CD25', 'NOTAGENE'], 'a name of several genes stays in a list');
  assert.equal(list.said.length, 2);
  assert.match(plainSentence(list.said[1]), /"CD25" is a name of IL2RA and ISG20/);
  const before = ran.length;
  await assert.rejects(color('CD25', agent), error => error.code === 'ambiguous-gene' && /IL2RA and ISG20/.test(error.message));
  await assert.rejects(color('GIG1', agent), error => error.code === 'no-such-gene' && /NKG7/.test(error.message));
  assert.equal(ran.length, before);
  // Another modality's feature is named by its own name too, which its action says where to find.
  asked = 0;
  dispatcher.setNamer(createGeneNamer({ state: { ...stateOf(), otherFeatures: async () => [], featuresAmong: names => names.filter(name => name === 'CD20').map(asked => ({ asked })) }, read }));
  assert.equal((await color('CD20', agent)).said, undefined);
  assert.deepEqual([ran.at(-1).field.key, asked], ['CD20', 0]);
  await color('CD20', {});
  assert.deepEqual([ran.at(-1).field.key, asked], ['CD20', 0], 'the person\'s own controls name their genes as they are typed');

  // Where the names cannot be read, an action is told of its gene as ever.
  const warned = t.mock.method(console, 'warn', () => {});
  dispatcher.setNamer(createGeneNamer({ state: stateOf(), read: async () => { throw new Error('No connection.'); } }));
  await color('CD20', agent);
  assert.equal(ran.at(-1).field.key, 'CD20');
  assert.equal(warned.mock.callCount(), 1);
});

test('a gene search of an agent finds common names, and says which of several genes a name is of', async t => {
  librarySite(t);
  const reads = createDatasetReads({ state: stateOf(), viewer: {}, dataSourceManager: null });
  const ask = async asked => {
    const answer = await reads.searchGenes(asked, { signal: null });
    assert.equal(schemaProblem(getActionCatalog().get('genes.search').result, answer), null);
    return answer;
  };
  assert.deepEqual(await ask({ names: ['cd3e', 'MS4A1'] }), { genes: ['CD3E', 'MS4A1'], matches: 2, total: 7, lacks: [] });
  const both = [{ name: 'CD20', genes: ['MS4A1'] }, { name: 'CD25', genes: ['IL2RA', 'ISG20'] }, { name: 'GIG1', genes: [], not_here: ['NKG7'] }];
  assert.deepEqual(await ask({ names: ['CD3E', 'CD20', 'CD25', 'GIG1', 'NOTAGENE'] }), { genes: ['CD3E', 'MS4A1'], matches: 2, total: 7, lacks: ['CD25', 'GIG1', 'NOTAGENE'], called: both });
  assert.deepEqual(await ask({ query: 'CD20', limit: 5 }), { genes: ['MS4A1', 'CD207'], matches: 2, total: 7, called: both.slice(0, 1) });
  const { genes, called } = await ask({ query: 'GIG1', limit: 5 });
  assert.deepEqual([genes, called], [[], both.slice(2)]);
});

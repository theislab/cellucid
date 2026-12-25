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

import { ActionRefused, createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createGeneNamer } from '../assets/js/app/actions/genes-named.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { bindTypedGenes } from '../assets/js/app/analysis/ui/components/typed-genes.js';
import { createGeneSetEditor } from '../assets/js/app/analysis/ui/components/gene-set-editor.js';
import { createGeneExpressionSelector } from '../assets/js/app/analysis/ui/components/selectors.js';
import { createDatasetReads } from '../assets/js/app/reads/dataset.js';
import { commonNamesIn, indexCommonNames } from '../assets/js/data/library/common-names.js';
import { readCommonNames } from '../assets/js/data/library/dataset-common-names.js';
import { plainSentence, quoteName } from '../assets/js/app/actions/targets/names.js';
import { schemaProblem } from '../assets/js/app/actions/schema.js';
import { rankGenesNamed, resolveTypedGene } from '../assets/js/app/utils/gene-lookup.js';
import { createFakeDocument, exportedGenes, mountGeneSelector, press, recordNotifications, search, statusRegion } from './helpers/gene-selector-harness.mjs';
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

test('a search lists the gene\'s own name first, then a common name\'s gene, then what holds the letters, and a name typed with its sign is the one that goes on so; Enter takes none where it is not clear', async () => {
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
  // A common name found by its letters and digits alone, beside a protein whose own name goes on from what is typed, sign and all.
  const labeled = [{ name: 'prot:CD20_TotalSeqB', feature: 'CD20_TotalSeqB', modality: 'prot' }];
  assert.deepEqual(await listed(['CD207', 'MS4A1'], 'CD20_', labeled), [['prot:CD20_TotalSeqB', 'MS4A1 (CD20)', 'CD207 (CD207)'], 0, []], 'the name being typed, however long the typing takes');
  assert.deepEqual(await listed(['CD207'], 'CD20_', labeled), [['prot:CD20_TotalSeqB', 'CD207 (CD207)'], 0, []], 'the gene it could be is not missed here');
  assert.deepEqual(await listed(['CD207', 'MS4A1'], 'CD20', labeled), [['MS4A1 (CD20)', 'prot:CD20_TotalSeqB', 'CD207'], 0, []], 'the common name itself is its gene\'s');
  // A gene whose own name holds the sign is found by it, whole or begun, before the gene its letters and digits are a common name of.
  assert.deepEqual(await listed(['MS4A1', 'CD20_HUMAN'], 'cd20_human'), [['CD20_HUMAN'], 0, []]);
  assert.deepEqual(await listed(['MS4A1', 'CD20_HUMAN'], 'CD20_h'), [['CD20_HUMAN'], 0, []]);
  assert.deepEqual(await listed(['MS4A1', 'CD_20'], 'CD_20'), [['CD_20', 'MS4A1 (CD20)'], 0, []]);
  assert.deepEqual(await listed(['MS4A1', 'CD_207'], 'CD_20'), [['CD_207', 'MS4A1 (CD20)'], 0, []]);
  assert.deepEqual(await listed(['MS4A1', 'VIM'], 'CD_20'), [['MS4A1 (CD20)'], 0, []], 'where no name goes on so, the common name is meant');
  assert.deepEqual(await listed(['PDCD1', 'PD1-L'], 'PD-1'), [['PDCD1 (PD-1)'], 0, []]);
  assert.deepEqual(await listed(['TNF', 'TNF-A1'], 'TNF-a'), [['TNF-A1', 'TNF (TNFA)'], 0, []]);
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

test('Enter in the sidebar\'s search waits for names still read, in the box or left, and takes what the name is, never what it only begins', async t => {
  let site = librarySite(t);
  const said = recordNotifications();
  let view = 'live';
  const searching = () => {
    const mounted = mountGeneSelector(exportedGenes(...GENES), { onLoad: async () => {}, state: { varData: stateOf().varData, getActiveViewId: () => view } });
    t.after(() => mounted.api.destroy());
    const release = site.hold();
    const enter = text => {
      search(mounted.dom, text);
      press(mounted.dom, 'Enter');
    };
    return { ...mounted, release, enter, status: () => statusRegion(mounted.dom).textContent };
  };

  const waiting = searching();
  waiting.enter('CD20');
  assert.deepEqual([waiting.shown, waiting.status()], [[], 'Reading the gene names…']);
  assert.equal(waiting.dom.geneDropdown.querySelector('.dropdown-note').readText(), 'Reading the gene names…', 'and beside the list');
  waiting.release();
  await until(() => waiting.shown.length === 1, 'a gene is shown');
  assert.deepEqual([waiting.shown, waiting.dom.geneSearch.value], [['MS4A1'], 'MS4A1'], 'not CD207, whose name begins so');
  // Read, they are waited for no more, nor is a gene's own name before they are.
  waiting.enter('CD8');
  await until(() => waiting.shown.length === 2, 'the next is shown');
  assert.equal(waiting.shown[1], 'CD8A');

  const own = searching();
  own.enter('cd3e');
  await until(() => own.shown.length === 1, 'a gene\'s own name waits for nothing');
  own.enter('CD25');
  own.release();
  await until(() => own.status().startsWith('CD25 is a name of IL2RA and ISG20'), 'whose the name is');
  own.enter('NOTAGENE1');
  assert.equal(own.status(), 'NOTAGENE1 is not a gene in this dataset.');
  assert.equal(own.shown.length, 1);

  // Left before they are read, the choice goes on: made, or why it is not, said.
  const left = searching();
  left.enter('CD20');
  left.dom.geneSearch.blur();
  assert.deepEqual([left.dom.geneDropdown.hidden, left.dom.geneSearch.value], [true, 'CD20'], 'the box names what was chosen');
  left.release();
  await until(() => left.shown.length === 1, 'the gene is shown');
  assert.deepEqual([left.shown, said], [['MS4A1'], []]);
  const none = searching();
  none.enter('NOTAGENE1');
  none.dom.geneSearch.blur();
  none.release();
  await until(() => said.length === 1, 'why there is none');
  assert.deepEqual([said, none.dom.geneSearch.value, none.shown], [[['info', 'NOTAGENE1 is not a gene in this dataset.']], '', []]);

  // Given up by Escape, by another text or by something else chosen, it chooses nothing; in another view it is said.
  const over = [];
  for (const giveUp of [({ dom }) => press(dom, 'Escape'), ({ dom }) => search(dom, 'ACT'), ({ api }) => api.forgetEntered(), () => { view = 'view_2'; }]) {
    const given = searching();
    given.enter('CD20');
    giveUp(given);
    given.release();
    over.push(given);
  }
  await until(() => said.length === 2, 'the last is answered');
  assert.deepEqual([over.map(({ shown }) => shown), said[1]], [[[], [], [], []], ['info', 'CD20 is not shown: another view was selected before the gene names were read.']]);

  // No network: the first waits until the read has failed, the next are taken by the genes' own names.
  view = 'live';
  site = librarySite(t);
  site.online = false;
  const offline = searching();
  offline.enter('CD20');
  offline.release();
  await until(() => offline.shown.length === 1, 'taken by the letters');
  assert.deepEqual([offline.shown[0], said.at(-1)], ['CD207', ['info', 'CD20 was taken as CD207. The common names of genes could not be read.']], 'and said so');
  offline.enter('NOTAGENE1');
  assert.match(offline.status(), /^NOTAGENE1 is not a gene in this dataset\. The common names of genes could not be read\./);
  const told = said.length;
  const answers = site.hold();
  offline.enter('MS4');
  await until(() => offline.shown.length === 2, 'the next at once');
  assert.deepEqual([offline.shown[1], said.slice(told)], ['MS4A1', [['info', 'MS4 was taken as MS4A1. The common names of genes could not be read.']]]);
  offline.enter('cd3e');
  await until(() => offline.shown.length === 3, 'and a gene\'s own name');
  assert.deepEqual([offline.shown[2], said.length], ['CD3E', told + 1], 'which is what it is');
  // Read after all, they say anew what the name entered is, beside the list drawn again.
  site.online = true;
  offline.enter('CD25');
  assert.equal(offline.status(), 'CD25 is not a gene in this dataset. The common names of genes could not be read.');
  answers();
  await until(() => offline.status().startsWith('CD25 is a name of IL2RA and ISG20'), 'whose the name is, once they are');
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
  let waits = 0;
  const editor = createGeneSetEditor({
    value: [{ name: 'Set 1', genes: [] }], getGenes: () => GENES, onChange: value => sets.push(value), onNaming: () => { waits++; }, readNames: readCommonNames,
  });
  t.after(() => editor.destroy());
  const enter = text => {
    const field = editor.root.querySelector('.gene-set-input').children[0];
    field.dispatch('focus');
    field.value = text;
    field.dispatch('input');
    field.dispatch('keydown', { key: 'Enter', preventDefault() {} });
    return field;
  };
  // Handed on once, by the genes' own names: until they are read it is drawn, and a run waits for it.
  enter('CD20, CD3E, CD25, CD8');
  assert.deepEqual([sets, waits], [[], 1]);
  await editor.naming();
  assert.deepEqual(sets, [[{ name: 'Set 1', genes: ['MS4A1', 'CD3E', 'CD25', 'CD8A'] }]]);
  assert.equal(editor.naming(), null);
  // A gene typed again, by its name or another, adds nothing: not the next gene named a little like it.
  for (const again of ['CD20', 'cd3e', 'CD8']) {
    const field = enter(again);
    assert.deepEqual([sets.length, field.value], [1, ''], again);
  }
});

test('Enter in an analysis\'s gene picker and in a list waits for names still read, and takes what the name is, never what it only begins', async t => {
  librarySite(t);
  drawnDocument();
  const told = recordNotifications();
  const names = await namesOf(ROWS, GENES);
  /** The other names, read when the test says: those of the genes, and those of another modality's features. */
  const reading = () => ({ common: Promise.withResolvers(), listing: Promise.withResolvers() });
  const picking = () => {
    const { common, listing } = reading();
    const chosen = [];
    let waits = 0;
    const picker = createGeneExpressionSelector({
      genes: GENES.map(key => ({ key })), onChange: gene => chosen.push(gene), label: '', readNames: () => common.promise, listing: listing.promise, onNaming: () => { waits += 1; },
    });
    const [box, list] = picker.root.children[0].children;
    const type = text => {
      box.value = text;
      box.dispatch('input');
    };
    const enter = text => {
      type(text);
      box.dispatch('keydown', { key: 'Enter', preventDefault() {} });
    };
    return { picker, box, list, chosen, type, enter, common, listed: listing.resolve, waits: () => waits };
  };

  const waiting = picking();
  waiting.type('CD20');
  assert.equal(waiting.list.querySelector('.active'), null, 'no gene stands ready that may be another');
  waiting.enter('CD20');
  assert.deepEqual([waiting.chosen, waiting.waits(), waiting.list.querySelector('.dropdown-note').readText()], [[], 1, 'Reading the gene names…']);
  // Left, it goes on, and the box names what is being chosen.
  waiting.box.blur();
  assert.deepEqual([waiting.list.hidden, waiting.box.value], [true, 'CD20']);
  waiting.listed();
  waiting.common.resolve(names);
  await waiting.picker.naming();
  assert.deepEqual([waiting.chosen, waiting.box.value, waiting.picker.naming()], [['MS4A1'], 'MS4A1', null], 'not CD207, whose name begins so');
  waiting.enter('CD8');
  assert.deepEqual(waiting.chosen.slice(1), ['CD8A'], 'read, they are waited for no more');

  const own = picking();
  own.enter('cd3e');
  assert.deepEqual([own.chosen, own.waits()], [['CD3E'], 0], 'a gene\'s own name waits for nothing');
  own.type('PD-1');
  assert.equal(own.list.readText(), 'Reading the gene names…', 'what it is is not known yet');
  own.enter('PD-1');
  own.listed();
  own.common.resolve(names);
  await own.picker.naming();
  assert.match(own.list.readText(), /PD-1 is PDCD1, which is not in this dataset\./);
  assert.deepEqual(own.chosen, ['CD3E']);

  const over = [({ type }) => type('ACT'), ({ box }) => box.dispatch('keydown', { key: 'Escape', preventDefault() {} }), ({ picker }) => picker.select('ACTB'), ({ picker }) => picker.giveUp()].map(giveUp => {
    const given = picking();
    given.enter('CD20');
    const read = given.picker.naming();
    giveUp(given);
    given.listed();
    given.common.resolve(names);
    return { ...given, read };
  });
  await Promise.all(over.map(({ read }) => read));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(over.map(({ picker, chosen }) => [picker.naming(), chosen]), over.map(() => [null, []]), 'given up, nothing is chosen once the names are read');
  for (const { box } of over) box.blur();
  assert.deepEqual(told, []);

  const unread = picking();
  unread.enter('CD20');
  unread.listed();
  unread.common.reject(new Error('no network'));
  await unread.picker.naming();
  assert.deepEqual([unread.chosen, told.splice(0)], [['CD207'], [['info', 'CD20 was taken as CD207. The common names of genes could not be read.']]], 'and said so');

  /** A list of genes, given `text` and Enter while the names are read; `move`: the arrow key first. */
  const listing = (text, { move = false } = {}) => {
    const { common, listing: features } = reading();
    const handed = [];
    let read = false;
    const editor = createGeneSetEditor({
      value: { name: 'List', genes: [] }, single: true, getGenes: () => GENES, onChange: value => handed.push(value.genes), readNames: () => common.promise,
      features: { proteins: () => false, list: () => [], read: () => (read ? null : features.promise), named: () => new Map() },
    });
    t.after(() => editor.destroy());
    const field = editor.root.querySelector('.gene-set-input').children[0];
    field.dispatch('focus');
    field.value = text;
    field.dispatch('input');
    if (move) field.dispatch('keydown', { key: 'ArrowDown', preventDefault() {} });
    field.dispatch('keydown', { key: 'Enter', preventDefault() {} });
    return { editor, handed, common, featuresRead: () => { read = true; features.resolve(); } };
  };
  for (const [text, genes] of [['CD20', ['MS4A1']], ['MS4', ['MS4A1']], ['CD25', ['CD25']], ['NOTAGENE', ['NOTAGENE']]]) {
    const given = listing(text);
    assert.deepEqual(given.handed, [], text);
    given.featuresRead();
    given.common.resolve(names);
    await given.editor.naming();
    assert.deepEqual(given.handed, [genes], text);
  }
  assert.deepEqual([listing('CD20', { move: true }).handed, listing('cd3e').handed], [[['CD207']], [['CD3E']]], 'the gene moved to, and one named so, are taken at once');
  const alone = listing('CD20');
  alone.featuresRead();
  alone.common.reject(new Error('no network'));
  await alone.editor.naming();
  assert.deepEqual([alone.handed, told], [[['CD207']], [['info', 'CD20 was taken as CD207. The common names of genes could not be read.']]]);
});

test('a list given while the names it needs are read is one change however they end, and none where another takes its place', async t => {
  librarySite(t);
  drawnDocument();
  const names = await namesOf(ROWS, GENES);
  /** An editor whose common names, and the names of another modality's features, are read when the test says. */
  const editing = () => {
    const [common, features] = [Promise.withResolvers(), Promise.withResolvers()];
    const handed = [];
    let read = false;
    const editor = createGeneSetEditor({
      value: { name: 'List', genes: [] }, single: true, getGenes: () => GENES, onChange: value => handed.push(value.genes), readNames: () => common.promise,
      features: {
        proteins: () => false, list: () => [], read: () => (read ? null : features.promise),
        named: asked => new Map(asked.filter(name => name === 'PDL1').map(name => [name, 'prot:PDL1'])),
      },
    });
    t.after(() => editor.destroy());
    const enter = text => {
      const field = editor.root.querySelector('.gene-set-input').children[0];
      field.dispatch('focus');
      field.value = text;
      field.dispatch('input');
      field.dispatch('keydown', { key: 'Enter', preventDefault() {} });
    };
    return { editor, handed, enter, common, featuresRead: () => { read = true; features.resolve(); } };
  };

  const both = editing();
  both.enter('CD20, PDL1');
  both.enter('CD3E');
  both.featuresRead();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(both.handed, [], 'the features are known, the common names are not');
  both.common.resolve(names);
  await both.editor.naming();
  assert.deepEqual(both.handed, [['MS4A1', 'prot:PDL1', 'CD3E']]);

  const unread = editing();
  unread.enter('CD20, CD3E');
  unread.featuresRead();
  unread.common.reject(new Error('no network'));
  await unread.editor.naming();
  assert.deepEqual(unread.handed, [['CD20', 'CD3E']], 'as it was typed where the common names cannot be read');

  const closed = editing();
  closed.enter('CD20, CD3E');
  closed.editor.handOn();
  assert.deepEqual([closed.handed, closed.editor.naming()], [[['CD20', 'CD3E']], null], 'the form goes: kept as it was given');

  const replaced = editing();
  replaced.enter('CD20, CD3E');
  const waited = replaced.editor.naming();
  replaced.editor.setValue({ name: 'List', genes: ['ACTB'] });
  await waited;
  replaced.featuresRead();
  replaced.common.resolve(names);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([replaced.handed, replaced.editor.getValue().genes], [[], ['ACTB']], 'a session\'s list is not the one typed');
});

test('a list of genes typed as one text is taken by the genes\' own names, and says what it understood', async t => {
  librarySite(t);
  drawnDocument();
  const input = globalThis.document.createElement('input');
  const taken = [];
  const over = new AbortController();
  t.after(() => over.abort());
  let waits = 0;
  const { line, naming } = bindTypedGenes({ input, genes: () => ({ names: GENES }), read: readCommonNames, take: text => taken.push(text), signal: over.signal, onNaming: () => { waits++; } });
  input.dispatch('focus');
  input.value = ' cd3e, MS4A1 ';
  input.dispatch('change');
  assert.deepEqual([taken, naming()], [['cd3e, MS4A1'], null], 'the genes\' own names stay as they are written, and wait for nothing');
  input.value = 'CD20, CD25, NOTAGENE';
  input.dispatch('change');
  assert.deepEqual([taken.length, waits], [1, 1], 'taken once the names are read');
  await naming();
  assert.deepEqual([taken.slice(1), input.value], [['MS4A1, CD25, NOTAGENE'], 'MS4A1, CD25, NOTAGENE']);
  assert.match(line.textContent, /CD20 is MS4A1\..*CD25.*IL2RA and ISG20/);
});

test('an agent\'s and a notebook\'s action runs and is recorded with the genes\' own names, says what it understood, is refused where one gene is wanted and several are meant, and says where the names cannot be read', async t => {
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

  // Where the names cannot be read, an action is told of its gene as ever, and what it answers, a refusal too, says so.
  t.mock.method(console, 'warn', () => {});
  dispatcher.setNamer(createGeneNamer({ state: stateOf(), read: async () => { throw new Error('No connection.'); } }));
  const taken = await dispatcher.dispatch('gene-set.save', { name: 'Mine', genes: ['CD20', 'CD3E'] }, agent);
  assert.deepEqual([ran.at(-1).genes, taken.said.length], [['CD20', 'CD3E'], 1]);
  assert.match(taken.said[0], /common names of genes could not be read/);
  dispatcher.provide('field.categories', ({ field }) => {
    throw new ActionRefused(`${quoteName(field.key)} is not a gene in this dataset`, { code: 'no-such-gene', missing: { kind: 'gene', name: field.key, field: null } });
  });
  const refusal = (key, meta) => dispatcher.dispatch('field.categories', { field: { source: 'var', key } }, meta).then(() => null, error => error);
  const refused = await refusal('CD20', agent);
  assert.equal(refused.message, `"CD20" is not a gene in this dataset. ${taken.said[0]}`);
  assert.deepEqual([refused.code, refused.missing], ['no-such-gene', { kind: 'gene', name: 'CD20', field: null }]);
  assert.equal((await refusal('CD20', {})).message, '"CD20" is not a gene in this dataset', 'the person\'s own controls read no common names');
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

test('a gene search of an agent says that the common names could not be read, where a name it was asked for needs them', async t => {
  librarySite(t).online = false;
  t.mock.method(console, 'warn', () => {});
  const reads = createDatasetReads({ state: stateOf(), viewer: {}, dataSourceManager: null });
  const ask = async asked => {
    const answer = await reads.searchGenes(asked, { signal: null });
    assert.equal(schemaProblem(getActionCatalog().get('genes.search').result, answer), null);
    return answer;
  };
  const { note, ...listed } = await ask({ names: ['CD3E', 'CD20'] });
  assert.deepEqual(listed, { genes: ['CD3E'], matches: 1, total: 7, lacks: ['CD20'] });
  assert.match(note, /common names of genes could not be read/);
  assert.equal((await ask({ query: 'CD20', limit: 5 })).note, note);
  assert.equal((await ask({ names: ['cd3e', 'MS4A1'] })).note, undefined);
});

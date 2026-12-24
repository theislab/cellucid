/**
 * Genes cross every boundary by their identifier, the var index name (as
 * cells cross by their original position). When the data mapping names the
 * genes by a var column (a person chose `feature_name` in Data mapping), the
 * name the viewer shows goes beside it: a gene set pushed from a notebook
 * with `adata.var_names[...]` resolves to the shown genes, and a gene set and
 * the gene the viewer colors by go out by identifier with the shown names
 * beside them. Named by the var index, the names are the identifiers and
 * nothing goes beside them.
 *
 * A gene a person renames is known by every name it had: a list, a result or
 * an agent that names it as before finds it, and it goes out by its
 * identifier as before.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DataState } from '../assets/js/app/state/core/data-state.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { schemaProblem } from '../assets/js/app/actions/schema.js';
import { resolveField } from '../assets/js/app/actions/targets/fields.js';
import { createDatasetReads } from '../assets/js/app/reads/dataset.js';
import { GenesPanelController } from '../assets/js/app/analysis/genes-panel/genes-panel-controller.js';
import { ONLY_HIGHLY_VARIABLE } from '../assets/js/app/analysis/options/marker-options.js';
import { createViewerHostResults } from '../assets/js/app/viewer-host/results.js';
import { countGeneFamilies, createGeneIndex, filterGenes, geneIdentities, matrixIdentities, namesGiven, resolveGenes } from '../assets/js/app/analysis/shared/gene-sets.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { namesakesOf, sharedNameText } from '../assets/js/data/gene-names.js';
import { matchGenes } from '../assets/js/data/library/gene-match.js';
import { encodeViewerResult } from '../assets/js/data/viewer-protocol.js';

/** The page's computed data with nothing computed (`app/compute/computed-data.js`). */
const NOTHING_COMPUTED = { mounted: () => ({ results: [], inputs: {} }), statusOf: () => null, subscribe: () => () => {} };

const SYMBOLS = ['SFTPC', 'EPCAM', 'CD3E', 'Cd3e'];
const IDS = ['ENSG00000168484', 'ENSG00000119888', 'ENSG00000198851', 'ENSMUSG00000032093'];
const varData = () => ({
  fields: SYMBOLS.map((key, gene) => ({ key, kind: 'continuous', path: `var/${gene}` })),
  geneNames: { source: 'feature_name', filledFromIndex: 0, renamed: [], ids: IDS },
});

test('a request names a gene by its identifier or its name, identifiers first; two genes answering one request are reported', () => {
  const data = varData();
  const index = createGeneIndex(SYMBOLS, geneIdentities(data));
  const result = resolveGenes(['ENSG00000168484', 'EPCAM', 'ensg00000198851', 'cd3e', 'NOPE'], index);
  assert.deepEqual(result.resolved, ['SFTPC', 'EPCAM', 'CD3E']);
  assert.deepEqual(result.unmatched, ['NOPE']);
  // `cd3e` is CD3E and Cd3e ignoring case: reported, not guessed.
  assert.deepEqual(result.ambiguous, [{ requested: 'cd3e', candidates: ['CD3E', 'Cd3e'] }]);
  // Without identities (names from the index), names alone.
  assert.deepEqual(resolveGenes(['ENSG00000168484'], SYMBOLS).unmatched, ['ENSG00000168484']);
  // Names from the index: identifiers are the names.
  const plain = geneIdentities({ fields: [{ key: 'ENSG1', path: 'var/0' }], geneNames: { source: null, ids: null } });
  assert.equal(plain.idOf('ENSG1'), 'ENSG1');
  assert.equal(geneIdentities(data).idOf('SFTPC'), 'ENSG00000168484');
  assert.equal(geneIdentities(data).idOf('a copy of a gene'), 'a copy of a gene');
  // An index that names a gene twice (10x symbols): shown made unique, each identified by the name the index holds,
  // and that name asks for the gene that kept it.
  const twice = geneIdentities({
    fields: ['RGS5', 'RGS5-1', 'SOD2'].map((key, gene) => ({ key, path: `var/${gene}` })),
    geneNames: { source: null, filledFromIndex: 0, renamed: [['RGS5', 'RGS5-1']], ids: null },
  });
  assert.deepEqual(['RGS5', 'RGS5-1', 'SOD2'].map(twice.idOf), ['RGS5', 'RGS5', 'SOD2']);
  assert.deepEqual(['RGS5', 'RGS5-1', 'SOD2'].map(twice.givenOf), ['RGS5', 'RGS5', 'SOD2']);
  const named = createGeneIndex(['RGS5', 'RGS5-1', 'SOD2'], twice);
  assert.deepEqual(resolveGenes(['RGS5', 'RGS5-1'], named), { resolved: ['RGS5', 'RGS5-1'], unmatched: [], ambiguous: [], renamed: [], shared: [] });
  // The name alone is the first of them, in any case, and never silently.
  for (const name of ['RGS5', 'rgs5']) {
    const { resolved, shared } = resolveGenes([name, 'SOD2'], named);
    assert.deepEqual([resolved, shared], [['RGS5', 'SOD2'], [{ requested: name, genes: ['RGS5', 'RGS5-1'] }]]);
  }
  assert.equal(sharedNameText({ requested: 'RGS5', genes: ['RGS5', 'RGS5-1'] }, { taken: true }),
    'RGS5 names 2 genes of this file, shown as RGS5 and RGS5-1: the first is taken.');
  assert.equal(sharedNameText({ requested: 'A', genes: ['A', 'A-1', 'A-2'], entries: [7, 1190, 0] }),
    'A names 3 genes of this file, shown as A, A-1 and A-2. Values stored: A 7, A-1 1,190, A-2 0.');
  assert.deepEqual([namesakesOf(twice, 'RGS5-1'), namesakesOf(twice, 'SOD2')], [{ requested: 'RGS5', genes: ['RGS5', 'RGS5-1'] }, null]);
  // An identifier two genes have, where a column names them; one that is a gene's name is that gene's.
  const ids = geneIdentities({
    fields: ['A', 'B', 'C'].map((key, gene) => ({ key, path: `var/${gene}` })),
    geneNames: { source: 'symbol', filledFromIndex: 0, renamed: [], ids: ['X', 'X', 'A'] },
  });
  assert.deepEqual([...ids.shared], [['X', ['A', 'B']]]);
  assert.deepEqual(resolveGenes(['X'], createGeneIndex(['A', 'B', 'C'], ids)).shared, [{ requested: 'X', genes: ['A', 'B'] }]);
});

/** A page's genes of names the file gives (`ids`: its var index, where a column names them), renamed as a person renames them. */
function renamed(keys, names, geneNames = {}) {
  const state = new DataState({}, null);
  state.pointCount = 1;
  state.cellIdentity = createCellIdentity({ nObs: 1 });
  state.obsData = { fields: [] };
  state.varData = {
    fields: keys.map((key, gene) => ({ key, kind: 'continuous', path: `var/${gene}` })),
    geneNames: { source: null, filledFromIndex: 0, renamed: [], ids: null, ...geneNames },
  };
  // What was known of the genes before is known no more once one is renamed.
  geneIdentities(state.varData);
  for (const [from, to] of Object.entries(names)) state.renameField('var', keys.indexOf(from), to);
  return state;
}
const shownIn = state => state.varData.fields.map(({ key }) => key);
const found = (state, names) => resolveGenes(names, createGeneIndex(shownIn(state), geneIdentities(state.varData)));

test('a gene a person renamed is found by every name it had, and goes out by its identifier', () => {
  const state = renamed(SYMBOLS, { CD3E: 'T marker' });
  assert.deepEqual(found(state, ['SFTPC', 'CD3E', 'T marker']), { resolved: ['SFTPC', 'T marker'], unmatched: [], ambiguous: [], renamed: [{ requested: 'CD3E', gene: 'T marker' }], shared: [] });
  assert.deepEqual(['T marker', 'CD3E', 'SFTPC'].map(geneIdentities(state.varData).idOf), ['CD3E', 'CD3E', 'SFTPC']);
  assert.equal(geneIdentities(state.varData).givenOf('T marker'), 'CD3E', 'a gene family is of the name the file gives');
  // The name given back is the only one again.
  state.revertFieldRename('var', 2);
  assert.deepEqual(found(state, ['CD3E', 'T marker']).unmatched, ['T marker']);
  assert.equal(namesGiven(state.varData).size, 0);

  // Named by a column: by the identifier, the name the column gives and the person's.
  const named = renamed(SYMBOLS, { CD3E: 'T marker' }, { source: 'feature_name', ids: IDS });
  for (const word of ['ENSG00000198851', 'ensg00000198851.7', 'CD3E', 'T marker', 't MARKER']) assert.deepEqual(found(named, [word]).resolved, ['T marker'], word);
  assert.deepEqual(['T marker', 'CD3E'].map(geneIdentities(named.varData).idOf), ['ENSG00000198851', 'ENSG00000198851']);

  // One of two genes of a name: by what it was shown as too, and still said to be one of the two.
  const twice = renamed(['RGS5', 'RGS5-1', 'SOD2'], { 'RGS5-1': 'Pericyte' }, { renamed: [['RGS5', 'RGS5-1']] });
  assert.deepEqual(found(twice, ['RGS5-1']).resolved, ['Pericyte']);
  assert.deepEqual(found(twice, ['RGS5']).shared, [{ requested: 'RGS5', genes: ['RGS5', 'Pericyte'] }]);
  assert.deepEqual(namesakesOf(geneIdentities(twice.varData), 'Pericyte'), { requested: 'RGS5', genes: ['RGS5', 'Pericyte'] });

  // A name one gene had and another was given: two genes answer it, and neither is guessed.
  const swapped = renamed(SYMBOLS, { CD3E: 'T marker', EPCAM: 'CD3E' });
  assert.deepEqual(found(swapped, ['CD3E', 'EPCAM']), { resolved: ['CD3E'], unmatched: [], ambiguous: [{ requested: 'CD3E', candidates: ['T marker', 'CD3E'] }], renamed: [{ requested: 'EPCAM', gene: 'CD3E' }], shared: [] });
});

test('a result made before a gene was renamed, and another matrix, name it as the dataset does, and are asked for it by either name', () => {
  const state = renamed(SYMBOLS, { CD3E: 'T marker' });
  const before = createGeneIndex(['SFTPC', 'CD3E'], geneIdentities(state.varData));
  assert.deepEqual(['T marker', 'CD3E'].map(name => resolveGenes([name], before).resolved), [['CD3E'], ['CD3E']]);

  const raw = { fields: ['CD3E', 'EXTRA', 'SFTPC'].map((key, gene) => ({ key, path: `var/raw/index/${gene}` })), geneNames: { source: null, renamed: [], ids: null } };
  const onRaw = called => createGeneIndex(['CD3E', 'EXTRA', 'SFTPC'], matrixIdentities(raw, called));
  assert.deepEqual(resolveGenes(['T marker', 'EXTRA'], onRaw(namesGiven(state.varData))).resolved, ['CD3E', 'EXTRA']);
  // A gene of the other matrix has the name the person gave one of this.
  const taken = renamed(SYMBOLS, { CD3E: 'EXTRA' });
  assert.deepEqual(resolveGenes(['EXTRA'], onRaw(namesGiven(taken.varData))).ambiguous, [{ requested: 'EXTRA', candidates: ['CD3E', 'EXTRA'] }]);
});

test('Only highly variable genes keeps a gene that was renamed', async () => {
  const state = renamed(SYMBOLS, { CD3E: 'T marker' });
  state.varFieldLoader = { highlyVariableGenes: async () => ['EPCAM', 'CD3E'] };
  const controller = Object.create(GenesPanelController.prototype);
  controller.dataLayer = { state, getGeneKeys: async () => shownIn(state), getGeneIdentities: async () => geneIdentities(state.varData) };
  const tested = given => controller.genesToTest({ matrix: 'mapped', excludeGenes: [], excludePattern: '', onlyGenes: 'all', onlyGenesList: null, ...given });
  assert.deepEqual(await tested({ onlyGenes: ONLY_HIGHLY_VARIABLE }), ['EPCAM', 'T marker']);
  assert.deepEqual(await tested({ onlyGenes: 'list', onlyGenesList: { name: 'Mine', genes: ['CD3E', 'SFTPC'] } }), ['SFTPC', 'T marker']);
});

test('a library file\'s genes are the ones the file of the data names so, whatever a person calls them', () => {
  const state = renamed(SYMBOLS, { CD3E: 'T marker', EPCAM: 'ACTB' }, { source: 'feature_name', ids: IDS });
  const match = matchGenes(['CD3E', 'EPCAM', 'ACTB', 'T marker'], { names: shownIn(state), identities: geneIdentities(state.varData) });
  assert.deepEqual([[...match.geneOf], match.missing, match.shared], [[['CD3E', 'T marker'], ['EPCAM', 'ACTB']], ['ACTB', 'T marker'], []]);
  // A result from before it was renamed has the name it had, and is of the same genes.
  const before = { names: ['SFTPC', 'CD3E'], identities: geneIdentities(state.varData) };
  for (const word of ['CD3E', 'ENSG00000198851', 'ENSG00000198851.3']) assert.deepEqual([...matchGenes([word], before).geneOf], [[word, 'CD3E']], word);
});

test('an agent finds and names a renamed gene by the name it had, and is told the name shown', async () => {
  const state = renamed(SYMBOLS, { SFTPC: 'AT2 marker' }, { source: 'feature_name', ids: IDS });
  const reads = createDatasetReads({ state, viewer: {}, dataSourceManager: null });
  const answer = await reads.searchGenes({ names: ['SFTPC', 'EPCAM', 'ENSG00000198851', 'NOPE'] }, { signal: null });
  assert.deepEqual(answer, {
    genes: ['AT2 marker', 'EPCAM', 'CD3E'], matches: 3, total: 4, lacks: ['NOPE'],
    other_name: [{ name: 'SFTPC', gene: 'AT2 marker' }, { name: 'ENSG00000198851', gene: 'CD3E' }],
  });
  assert.equal(schemaProblem(getActionCatalog().get('genes.search').result, answer), null);
  assert.deepEqual((await reads.searchGenes({ query: 'sftp', limit: 5 }, { signal: null })).genes, ['AT2 marker']);
  for (const key of ['AT2 marker', 'SFTPC', 'ENSG00000168484']) assert.equal(resolveField(state, { source: 'var', key }).index, 0, key);
  assert.throws(() => resolveField(state, { source: 'var', key: 'NOPE' }), { code: 'no-such-gene' });
});

test('a gene filter reads the names the file gives: every gene of a family\'s name, and a pattern of either name', () => {
  const genes = ['HBA1', 'HBA1-1', 'MT-CO1', 'CD3E'];
  const { givenOf } = geneIdentities({
    fields: genes.map((key, gene) => ({ key, path: `var/${gene}` })),
    geneNames: { source: null, filledFromIndex: 0, renamed: [['HBA1', 'HBA1-1']], ids: null },
  });
  assert.equal(countGeneFamilies(genes.map(givenOf)).hemo, 2);
  const left = filters => filterGenes(genes, { exclude: [], pattern: '', only: null, givenOf, ...filters });
  assert.deepEqual(left({ exclude: ['hemo', 'mito'] }), ['CD3E']);
  assert.deepEqual(left({ pattern: '^HBA1$' }), ['MT-CO1', 'CD3E']);
  assert.deepEqual(left({ pattern: '-1$' }), ['HBA1', 'MT-CO1', 'CD3E'], 'a pattern of the name shown');
});

test('a gene search names every gene of a name the file gives to several, whichever of them it answers, and where a name no gene has is', async () => {
  const shown = ['MATR3', 'EPCAM', 'MATR3-1'];
  const state = {
    pointCount: 1,
    cellIdentity: createCellIdentity({ nObs: 1 }),
    findGeneNamesChoice: async names => (names.includes('CD326') ? { value: 'column:alias', label: 'alias', names: ['CD326'] } : null),
    varData: {
      fields: shown.map((key, gene) => ({ key, kind: 'continuous', path: `var/${gene}` })),
      geneNames: { source: null, filledFromIndex: 0, renamed: [['MATR3', 'MATR3-1']], ids: null },
    },
  };
  const reads = createDatasetReads({ state, viewer: {}, dataSourceManager: null });
  const both = [{ name: 'MATR3', genes: ['MATR3', 'MATR3-1'] }];
  for (const [asked, genes, sameName] of [[{ names: ['MATR3', 'EPCAM'] }, ['MATR3', 'EPCAM'], both], [{ query: 'MATR3-1', limit: 5 }, ['MATR3-1'], both], [{ names: ['EPCAM'] }, ['EPCAM'], undefined]]) {
    const answer = await reads.searchGenes(asked, { signal: null });
    assert.deepEqual([answer.genes, answer.same_name, answer.named_in], [genes, sameName, undefined]);
    assert.equal(schemaProblem(getActionCatalog().get('genes.search').result, answer), null);
  }
  for (const asked of [{ names: ['EPCAM', 'CD326', 'NOTAGENE'] }, { query: ' CD326 ', limit: 5 }]) {
    const answer = await reads.searchGenes(asked, { signal: null });
    assert.deepEqual(answer.named_in, { gene_names: 'column:alias', names: ['CD326'] });
    assert.equal(schemaProblem(getActionCatalog().get('genes.search').result, answer), null);
  }
});

test('gene sets and the gene the viewer colors by go out by identifier', async () => {
  const state = new DataState({}, null);
  state.pointCount = 4;
  state.highlightArray = new Uint8Array(4);
  state.categoryTransparency = new Uint8Array(4).fill(1);
  state.obsData = { fields: [] };
  state.varData = varData();
  const sent = [];
  const source = {
    acceptsEvent: () => true,
    isConnected: () => true,
    getShownHostDataset: () => 'example',
    notifyResult(result) {
      sent.push({ header: encodeViewerResult(result).header, cells: result.cells, values: result.values });
      return true;
    },
    notifyResultRemoved() { return true; },
    notifyResults() { return true; },
    notifyColorBy(colorBy) { sent.push({ colorBy }); return true; },
  };
  const results = createViewerHostResults({ history: { getCurrentHistory: () => null, subscribeCurrentHistory: () => () => {} }, state, viewerHostSource: source, getCellIdentity: () => createCellIdentity({ nObs: 4 }), computed: NOTHING_COMPUTED });
  state.getDerivedResults().replaceOwned('markers', {
    geneSets: [{ name: 'AT2', description: 'Marker genes', genes: ['SFTPC', 'EPCAM'] }],
    scores: [],
  });
  state.activeFieldSource = 'var';
  state.activeVarFieldIndex = 0;
  state.getActiveField = () => state.varData.fields[0];
  await results.resync();
  const set = sent.find(item => item.header?.id === 'markers:AT2');
  assert.deepEqual(set.header.meta.genes, ['ENSG00000168484', 'ENSG00000119888']);
  assert.deepEqual(set.header.meta.symbols, ['SFTPC', 'EPCAM']);
  // By identifier, with the name the viewer shows beside it (protocol `color_by.symbol`).
  assert.deepEqual(sent.find(item => item.colorBy)?.colorBy, { field: 'ENSG00000168484', source: 'var', symbol: 'SFTPC', cells_read: null });
  // A gene read for a sample of the open cells (the first 2 of 4): how many (`color_by.cells_read`).
  state.noteGeneSample({ cells: 2, of: 4 });
  sent.length = 0;
  await results.resync();
  assert.deepEqual(sent.find(item => item.colorBy)?.colorBy, { field: 'ENSG00000168484', source: 'var', symbol: 'SFTPC', cells_read: 2 });
  state.noteGeneSample(null);
  results.dispose();
});

test('named by the var index, genes go out by it alone: no symbols, no color-by symbol', async () => {
  const state = new DataState({}, null);
  state.pointCount = 4;
  state.highlightArray = new Uint8Array(4);
  state.categoryTransparency = new Uint8Array(4).fill(1);
  state.obsData = { fields: [{ key: 'cell_type', kind: 'category' }] };
  state.varData = {
    fields: IDS.map((key, gene) => ({ key, kind: 'continuous', path: `var/${gene}` })),
    geneNames: { source: null, filledFromIndex: 0, renamed: [], ids: null },
  };
  const sent = [];
  const source = {
    acceptsEvent: () => true,
    isConnected: () => true,
    getShownHostDataset: () => 'example',
    notifyResult(result) {
      sent.push({ header: encodeViewerResult(result).header, cells: result.cells, values: result.values });
      return true;
    },
    notifyResultRemoved() { return true; },
    notifyResults() { return true; },
    notifyColorBy(colorBy) { sent.push({ colorBy }); return true; },
  };
  const results = createViewerHostResults({ history: { getCurrentHistory: () => null, subscribeCurrentHistory: () => () => {} }, state, viewerHostSource: source, getCellIdentity: () => createCellIdentity({ nObs: 4 }), computed: NOTHING_COMPUTED });
  state.getDerivedResults().replaceOwned('markers', {
    geneSets: [{ name: 'AT2', description: 'Marker genes', genes: [IDS[0], IDS[1]] }],
    scores: [],
  });
  state.activeFieldSource = 'var';
  state.activeVarFieldIndex = 0;
  state.getActiveField = () => state.varData.fields[0];
  await results.resync();
  const set = sent.find(item => item.header?.id === 'markers:AT2');
  assert.deepEqual(set.header.meta.genes, [IDS[0], IDS[1]]);
  assert.equal(set.header.meta.symbols, null);
  assert.deepEqual(sent.find(item => item.colorBy)?.colorBy, { field: IDS[0], source: 'var', symbol: null, cells_read: null });
  results.dispose();
});

/**
 * The first view of a dataset never waits for gene names
 * (`DataState.listPublishedGenes`).
 *
 * Opening, the dataset identity and the generation a dataset is published
 * with read no gene name: the identity counts the genes from metadata, and
 * the mapping names the genes by the var index. Right after the first view
 * the gene list is read -- the var index of the shown matrix, and nothing
 * else (a CELLxGENE-shaped file: Ensembl ids in the index, symbols in
 * `var['feature_name']`, which is read only when Data mapping chooses it) --
 * and the pending state ends. A change of the gene list resets what the
 * analyses computed from it; a change of the highly variable genes alone
 * does not.
 */
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { DataState } from '../assets/js/app/state/core/data-state.js';
import { createMappingLayoutProvider } from '../assets/js/app/state/managers/mapping-manager.js';
import { AnnDataFileSource } from '../assets/js/data/anndata-file-source.js';
import { createVarFieldLoader, loadDatasetGeneration, loadMappingCandidates } from '../assets/js/data/data-loaders.js';
import { getDataSourceManager } from '../assets/js/data/data-source-manager.js';
import { DimensionManager } from '../assets/js/data/dimension-manager.js';
import { MAPPING_CANDIDATES_ROUTE, resolveAnnDataMapping } from '../assets/js/data/dataset-mapping.js';
import { getReadActivityLog } from '../assets/js/data/read-activity-log.js';
import { recordReadActivities } from './helpers/read-activities.mjs';
import { beginCellsChange, cellWorkRunning, cellWorkSettled } from '../assets/js/data/open-cells-work.js';
import { settle } from './helpers/virtual-time.mjs';
import { cancelled } from '../assets/js/utils/abort.js';

const FIXTURES = new URL('./fixtures/gene-read/', import.meta.url);
const EXPECTED = JSON.parse(readFileSync(new URL('cellxgene-shaped.expected.json', FIXTURES), 'utf8'));
const BYTES = new Uint8Array(readFileSync(new URL('cellxgene-shaped.h5ad', FIXTURES)));
const DATASET_ID = 'first-view-genes';
const BASE = `anndata://${DATASET_ID}/`;

/** The gene-name reads the activity log told of, by label. */
const reads = recordReadActivities();
const nameReads = () => reads.all().filter(entry => entry.kind === 'names').map(entry => entry.label);

function quiet(t) {
  const { log, warn, info } = console;
  console.log = () => {};
  console.warn = () => {};
  console.info = () => {};
  t.after(() => Object.assign(console, { log, warn, info }));
}

/** The CELLxGENE-shaped file opened, as the app opens it, and made active. */
async function openActive(t) {
  quiet(t);
  getReadActivityLog().clear();
  reads.clear();
  const source = new AnnDataFileSource();
  await source.loadFile(new File([BYTES], 'hlca.h5ad'), { datasetId: DATASET_ID });
  const manager = getDataSourceManager();
  const previous = { activeSource: manager.activeSource, activeDatasetId: manager.activeDatasetId };
  manager.activeSource = source;
  manager.activeDatasetId = DATASET_ID;
  t.after(() => {
    manager.activeSource = previous.activeSource;
    manager.activeDatasetId = previous.activeDatasetId;
    source.clear();
  });
  return source;
}

/** Everything the first view is staged from (`app/main.js` `stageDatasetRuntime`). */
async function stageFirstView() {
  const signal = new AbortController().signal;
  const generation = await loadDatasetGeneration(BASE, { expectedIdentityId: DATASET_ID, signal });
  const candidates = await loadMappingCandidates(`${BASE}${MAPPING_CANDIDATES_ROUTE}`, { signal });
  return { generation, candidates, mapping: resolveAnnDataMapping(candidates, generation.identity) };
}

/** A DataState with the staged dataset published, its gene list pending. */
function publish({ generation, candidates, mapping }) {
  const state = new DataState(null, null);
  state.viewer = new Proxy({ getViewLayout: () => ({ mode: 'grid' }) }, {
    get(target, property) {
      return Object.hasOwn(target, property) ? target[property] : () => {};
    },
  });
  state.pointCount = generation.identity.stats.n_cells;
  // The obs table and the color buffers as published, no field read: what a view's coloring is put back over.
  const cells = generation.identity.stats.n_cells;
  state.obsData = { fields: [] };
  state.colorsArray = new Uint8Array(cells * 4);
  state.categoryTransparency = new Uint8Array(cells).fill(1);
  state.cellVisibilityMask = new Uint8Array(cells).fill(1);
  const dimensionManager = new DimensionManager({ baseUrl: BASE });
  dimensionManager.initFromMetadata(generation.identity.embeddings);
  dimensionManager.setLayoutProvider(createMappingLayoutProvider(candidates));
  dimensionManager.publishCellCount(generation.identity.stats.n_cells);
  state.setDimensionManager(dimensionManager);
  state.initVarData({ fields: [] });
  // The genes' loader as the app publishes it (`app/dataset/publication.js`): no gene name read.
  state.setVarFieldLoader(createVarFieldLoader(`${BASE}var`, { pointCount: cells, highlyVariable: mapping.highlyVariable }));
  state.beginGeneListing(generation.identity.stats.n_genes > 0);
  state._resetViewContexts();
  state.publishDatasetMapping({ mapping, candidates, origin: 'default' });
  state.setMappingRuntime({
    getBaseUrl: () => BASE,
    createVectorFieldManager: () => { throw new Error('not exercised'); },
    getConnectivityGraph: () => ({ summary: null, url: null, edges: null }),
    replaceConnectivityGraph: () => { throw new Error('not exercised'); },
    resetGeneAnalysis: () => { analysisResets += 1; return analysesUnmade; },
  });
  let analysisResets = 0;
  /** What the analyses' reset resolves with: held open by a test, a change of the genes ends after it. @type {Promise<void>} */
  let analysesUnmade = Promise.resolve();
  const events = [];
  for (const name of ['mapping:changed', 'genes:listed', 'mapping:choices-changed']) {
    state.on(name, payload => events.push([name, payload]));
  }
  return { state, events, analysisResets: () => analysisResets, holdAnalyses: until => { analysesUnmade = until; } };
}

test('the first view reads no gene name: opening, the identity and the generation', async t => {
  await openActive(t);
  const { generation, candidates, mapping } = await stageFirstView();
  assert.deepEqual(nameReads(), [], 'no gene name is read before the first view');
  // The gene count is metadata.
  assert.equal(generation.identity.stats.n_genes, EXPECTED.n_vars);
  assert.equal(Object.hasOwn(generation, 'geneList'), false);
  // The var index names the genes: no column is guessed.
  assert.equal(candidates.defaults.geneNames, 'index');
  assert.equal(candidates.guessed.includes('geneNames'), false);
  assert.equal(mapping.geneNames, 'index');
  assert.equal(mapping.expression, 'X');
});

test('after the first view the var index alone is read, and its gene list replaces the pending state', async t => {
  await openActive(t);
  const { state, events } = publish(await stageFirstView());
  // Published, pending.
  assert.equal(state.areGenesPending(), true);
  assert.equal(state.getDataMapping().geneNames, 'index');
  assert.deepEqual(state.varData.fields, []);
  let waited = false;
  const waiting = state.whenGenesListed().then(() => { waited = true; });

  await state.listPublishedGenes();
  await waiting;
  assert.equal(waited, true);
  assert.equal(state.areGenesPending(), false);
  assert.equal(state.getGeneListFailure(), null);
  // The genes are named by the index; no other column is read.
  assert.equal(state.getDataMapping().geneNames, 'index');
  assert.deepEqual(state.varData.fields.map(field => field.key), EXPECTED.ids);
  assert.equal(state.varData.geneNames.ids, null);
  assert.deepEqual(state.getGuessedMappingGroups(), []);
  assert.deepEqual(nameReads(), ['gene names of var']);
  // The mapping did not change: only the list is announced.
  assert.deepEqual(events.map(([name]) => name), ['genes:listed']);
});

test('choosing a var column as gene names in Data mapping names the genes by it, the index beside them', async t => {
  await openActive(t);
  const { state } = publish(await stageFirstView());
  await state.listPublishedGenes();
  assert.equal((await state.applyDataMapping({ ...state.getDataMapping(), geneNames: 'column:feature_name' }, { origin: 'user' })).changed, true);
  assert.equal(state.getDataMapping().geneNames, 'column:feature_name');
  assert.deepEqual(state.varData.fields.map(field => field.key), EXPECTED.symbols);
  assert.deepEqual(state.varData.geneNames.ids, EXPECTED.ids);
  assert.deepEqual(nameReads(), ['gene names of var', "gene names from var['feature_name']"]);
  // An analysis matrix opened now is named as the mapping says.
  const opened = await state.openExpressionMatrix('X');
  assert.deepEqual(opened.fields.map(field => field.key), EXPECTED.symbols);
});

test('a name no gene shown has is found in the text column that holds it, read when asked, and naming by it lists the gene', async t => {
  await openActive(t);
  const { state } = publish(await stageFirstView());
  await state.listPublishedGenes();
  const signal = new AbortController().signal;
  // A symbol of a file named by identifiers, in any case.
  assert.deepEqual(await state.findGeneNamesChoice(['cd3e'], { signal }), { value: 'column:feature_name', label: 'feature_name', names: ['cd3e'] });
  assert.deepEqual(nameReads(), ['gene names of var', "gene names from var['feature_name']"], 'no column after the one that holds it');
  // Of a list, the names it holds; read once, it is not read again.
  assert.deepEqual((await state.findGeneNamesChoice(['CD3E', 'NOTAGENE', 'LYZ'], { signal })).names, ['CD3E', 'LYZ']);
  assert.equal(nameReads().filter(label => label.includes('feature_name')).length, 1);
  // What a column says of many genes names none of them, and what no column holds is nowhere.
  assert.equal(await state.findGeneNamesChoice(['protein_coding'], { signal }), null);
  assert.equal(await state.findGeneNamesChoice(['NOTAGENE'], { signal }), null);
  // Named by the column, the identifiers are in the index, whatever their version.
  await state.applyDataMapping({ ...state.getDataMapping(), geneNames: 'column:feature_name' }, { origin: 'user' });
  assert.ok(state.varData.fields.some(field => field.key === 'CD3E'));
  const id = `${EXPECTED.ids[EXPECTED.symbols.indexOf('CD3E')]}.7`;
  assert.deepEqual(await state.findGeneNamesChoice([id], { signal }), { value: 'index', label: 'var index', names: [id] });
});

test('the analyses are reset when the genes change; a change of the highly variable genes or of how the matrices are read keeps the gene list, its values and the var axis, and a loader marks the new column', async t => {
  await openActive(t);
  const { state, analysisResets, holdAnalyses } = publish(await stageFirstView());
  await state.listPublishedGenes();
  // What a listener reads when told: the gene loader of the column marked now.
  const marked = [];
  state.on('highly-variable:changed', () => marked.push(state.varFieldLoader));
  const axisChanges = [];
  state.on('var-axis:changed', payload => axisChanges.push(payload));
  const genes = state.varData.fields.map(field => field.key);
  const listed = { varData: state.varData, generation: state.getVarAxisGeneration(), reads: nameReads().length, loader: state.varFieldLoader };
  // A boolean var column chosen as the highly variable genes, as a computed gene selection is when it lands: the
  // same genes with the same values, so nothing the analyses computed is of another gene list. They are told
  // which genes are marked now.
  assert.equal(state.getDataMapping().highlyVariable, null);
  assert.equal(await listed.loader.highlyVariableGenes(), null);
  assert.equal((await state.applyDataMapping({ ...state.getDataMapping(), highlyVariable: 'feature_is_filtered' }, { origin: 'user' })).changed, true);
  assert.equal(analysisResets(), 0);
  assert.equal(state.getDataMapping().highlyVariable, 'feature_is_filtered');
  assert.deepEqual(marked, [state.varFieldLoader]);
  // The gene list shown is kept: not read again, not published anew, its views and values as they were.
  assert.equal(nameReads().length, listed.reads, 'no gene list is read');
  assert.equal(state.varData, listed.varData);
  assert.equal(state.getVarAxisGeneration(), listed.generation);
  assert.deepEqual(axisChanges, []);
  assert.deepEqual(state.varData.fields.map(field => field.key), genes);
  // Its loader is made anew for the column: it marks the genes the column marks, the earlier one none.
  assert.notEqual(state.varFieldLoader, listed.loader);
  const flags = await state.varFieldLoader.highlyVariableGenes();
  assert.ok(Array.isArray(flags) && flags.every(gene => genes.includes(gene)), 'the genes the column marks, named on the gene list');
  // A change stopped as it is published is put back, and the analyses are told the earlier genes are marked again.
  const before = state.getDataMapping();
  const loaderBefore = state.varFieldLoader;
  const stop = new AbortController();
  const stopOnce = () => { state.off('highly-variable:changed', stopOnce); stop.abort(); };
  state.on('highly-variable:changed', stopOnce);
  await assert.rejects(state.applyDataMapping({ ...before, highlyVariable: null }, { origin: 'user', signal: stop.signal }), { name: 'AbortError' });
  assert.equal(state.getDataMapping(), before);
  assert.equal(state.varFieldLoader, loaderBefore);
  assert.equal(marked.at(-1), loaderBefore);
  assert.equal(analysisResets(), 0);
  assert.equal(state.varData, listed.varData);
  assert.deepEqual(axisChanges, []);
  // Whether the matrix's values are logged, a person's word or what they tell once they are read, changes no gene
  // and no value: the list and its loader stay, and so do the analyses, a run that waited for it among them.
  const read = state.getDataMapping().log1p;
  for (const log1p of [{ X: { base: 2 } }, read]) {
    assert.equal((await state.applyDataMapping({ ...state.getDataMapping(), log1p }, { origin: 'user' })).changed, true);
    assert.deepEqual(state.getDataMapping().log1p, log1p);
    assert.deepEqual([analysisResets(), state.varFieldLoader === loaderBefore, state.varData === listed.varData, axisChanges], [0, true, true, []]);
  }
  // Other gene names are another gene list: it is read and published, and what was computed from the earlier one
  // is let go, before the change ends: whatever comes next finds the analyses whole.
  let unmade = false;
  holdAnalyses(new Promise(resolve => { setImmediate(() => { unmade = true; resolve(); }); }));
  assert.equal((await state.applyDataMapping({ ...state.getDataMapping(), geneNames: 'column:feature_name' }, { origin: 'user' })).changed, true);
  assert.deepEqual([analysisResets(), unmade], [1, true]);
  assert.ok(nameReads().length > listed.reads, 'the gene list of the other names is read');
  assert.equal(state.getVarAxisGeneration(), listed.generation + 1);
  assert.deepEqual(state.varData.fields.map(field => field.key), EXPECTED.symbols);
});

test('a mapping change waits for the gene list, then applies', async t => {
  await openActive(t);
  const { state } = publish(await stageFirstView());
  const next = { ...state.getDataMapping(), geneNames: 'column:feature_name' };
  const applied = state.applyDataMapping(next, { origin: 'user' });
  await state.listPublishedGenes();
  assert.equal((await applied).changed, true);
  assert.equal(state.getDataMapping().geneNames, 'column:feature_name');
  assert.equal(state.varData.fields[0].key, EXPECTED.symbols[0]);
});

test('a data-mapping change waits for a change of the open cells under way, and the next one waits for it', async t => {
  await openActive(t);
  const { state } = publish(await stageFirstView());
  await state.listPublishedGenes();
  const next = { ...state.getDataMapping(), geneNames: 'column:feature_name' };
  // A progressive opening growing: the change reads nothing until it ends.
  const end = beginCellsChange();
  const applied = state.applyDataMapping(next, { origin: 'user' });
  // Idle: whatever the change could read without waiting has been read.
  await settle();
  assert.deepEqual(nameReads(), ['gene names of var'], 'nothing is read while the open cells change');
  assert.equal(state.getDataMapping().geneNames, 'index');
  end();
  // Under way, it is work on the open cells: the next change of them waits
  // for it (`cellWorkSettled`).
  let tracked = false;
  for (let turn = 0; turn < 10_000 && !tracked; turn++) {
    tracked = cellWorkRunning();
    if (!tracked) await Promise.resolve();
  }
  assert.equal(tracked, true, 'the change is work on the open cells');
  assert.equal((await applied).changed, true);
  await cellWorkSettled();
  assert.equal(state.getDataMapping().geneNames, 'column:feature_name');
  assert.deepEqual(state.varData.fields.map(field => field.key), EXPECTED.symbols);
});

test('a gene list that cannot be read says why, one whose read is stopped (the page left) stops unsaid, and a dataset replaced first supersedes it', async t => {
  quiet(t);
  const manager = getDataSourceManager();
  const previous = { activeSource: manager.activeSource, activeDatasetId: manager.activeDatasetId };
  t.after(() => {
    manager.activeSource = previous.activeSource;
    manager.activeDatasetId = previous.activeDatasetId;
  });
  const failing = {
    getGeneList: async () => { throw new Error('the var index could not be read'); },
  };
  manager.activeSource = { getType: () => 'anndata', datasetId: DATASET_ID, getAdapter: () => failing };
  manager.activeDatasetId = DATASET_ID;
  const state = new DataState(null, null);
  state.pointCount = 3;
  state.dataMapping = null;
  state.setMappingRuntime({
    getBaseUrl: () => BASE,
    createVectorFieldManager: () => null,
    getConnectivityGraph: () => null,
    replaceConnectivityGraph: () => {},
    resetGeneAnalysis: () => {},
  });
  state.dataMapping = Object.freeze({ kind: 'anndata', expression: 'X', geneNames: 'index' });
  state._mappingCandidates = { modalities: null, var: { n_vars: 3 }, raw: null, kind: 'anndata' };
  const listed = [];
  state.on('genes:listed', payload => listed.push(payload));
  state.beginGeneListing(true);
  const waiting = state.whenGenesListed();
  await assert.rejects(state.listPublishedGenes(), /the var index could not be read/);
  await assert.rejects(waiting, /the var index could not be read/);
  assert.equal(state.areGenesPending(), false);
  assert.match(state.getGeneListFailure().message, /the var index could not be read/);
  assert.equal(listed.length, 1);
  assert.match(listed[0].failure.message, /could not be read/);

  // A read stopped under it is no failure: its waiters and its caller are
  // handed the cancellation, and nothing is listed, failed or said.
  const stop = cancelled('page-left', 'The page was left; its AnnData reads were ended.');
  failing.getGeneList = async () => { throw stop; };
  state.beginGeneListing(true);
  const stopped = state.whenGenesListed();
  await assert.rejects(state.listPublishedGenes(), error => error === stop);
  await assert.rejects(stopped, error => error === stop);
  assert.equal(state.areGenesPending(), false);
  assert.equal(state.getGeneListFailure(), null);
  assert.equal(listed.length, 1, 'genes:listed is not emitted for a stopped read');

  // Another dataset published while one is pending supersedes its waiters.
  state.beginGeneListing(true);
  const superseded = state.whenGenesListed();
  state.beginGeneListing(false);
  await assert.rejects(superseded, { name: 'AbortError' });
  assert.equal(state.areGenesPending(), false);
  await state.whenGenesListed();
});

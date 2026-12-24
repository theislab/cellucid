/**
 * The round trip on the viewer's side: what a person made, published to the
 * host as viewer-protocol results (`app/viewer-host/results.js`), and the
 * files the web app exports with no notebook (`app/exports/cell-exports.js`,
 * `formats/hdf5/writer.js`): an obs-name CSV, an obs-column CSV, a GMT file
 * and an `.h5ad` subset that Cellucid's own reader and Python's anndata read
 * back exactly.
 */
// Where this machine has them, anndata and h5dump read the files it writes, in child processes.
import './helpers/process-of-its-own.mjs';
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import { getActions } from '../assets/js/app/actions/index.js';
import { installFieldActions } from '../assets/js/app/state/actions/field-actions.js';
import { DataState } from '../assets/js/app/state/core/data-state.js';
import { createFieldOverlaysDomain } from '../assets/js/app/state/domains/field-overlays.js';
import { createViewerHostResults } from '../assets/js/app/viewer-host/results.js';
import { DerivedResultsRegistry } from '../assets/js/app/registries/derived-results.js';
import { formatGmt, parseGmt } from '../assets/js/data/gene-sets/gmt.js';
import {
  CATEGORIES_ROW, CSV_KINDS, KIND_ROW, OBS_NAME_COLUMN, columnName, csvCell, fieldCsv, float32Text, highlightsCsv, highlightsH5ad,
} from '../assets/js/app/exports/cell-exports.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { orderedCellIdentity } from './helpers/ordered-cell-identity.mjs';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { booleanAttribute, group, numericDataset, stringDataset, writeHdf5 } from '../assets/js/formats/hdf5/writer.js';
import { colorsOf } from './helpers/category-state.mjs';
import { until } from './helpers/until.mjs';
import { settle } from './helpers/virtual-time.mjs';
import { matrixRows } from './helpers/matrix-rows.mjs';
import { runChild } from './helpers/sync-child.mjs';
import { PYTHON, SKIP as PYTHON_SKIP } from './helpers/anndata-copy-python.mjs';

// Every temporary folder a test makes, removed once the file's tests are done.
const madeFolders = [];
after(() => {
  for (const folder of madeFolders) rmSync(folder, { recursive: true, force: true });
});

function temporaryFolder(prefix) {
  const folder = mkdtempSync(path.join(tmpdir(), prefix));
  madeFolders.push(folder);
  return folder;
}

const MiB = 1024 * 1024;

/** A viewer host source that records what it sends. */
function recordingSource(shown = { dataset: 'example' }) {
  const sent = [];
  return {
    sent,
    shown,
    acceptsEvent: () => true,
    isConnected: () => true,
    getShownHostDataset: () => shown.dataset,
    notifyResult(result) {
      sent.push({ header: encodeViewerResultFrame(result).header, cells: result.cells, values: result.values });
      return true;
    },
    notifyResultRemoved(removal) { sent.push({ removed: removal }); return true; },
    notifyResults(inventory) { sent.push({ inventory }); return true; },
    notifyColorBy(colorBy) { sent.push({ colorBy }); return true; },
  };
}

let encodeViewerResultFrame;
test.before(async () => {
  ({ encodeViewerResult: encodeViewerResultFrame } = await import('../assets/js/data/viewer-protocol.js'));
});

/**
 * The page's computed data as the results publisher reads it
 * (`app/compute/computed-data.js`): the results the reader presents, each
 * made here or not, and a word after each mount. `mount` presents others
 * and says so.
 *
 * @param {Array<{id: string, keys: string[], made?: boolean, method?: string, params?: object}>} [results] - Each result, by
 *   its obs keys, and what its step asked of its method
 */
function computedData(results = []) {
  const listeners = new Set();
  let mounted = null;
  let made = null;
  const api = {
    mounted: () => mounted,
    statusOf: id => (made.has(id) ? { made: made.get(id) } : null),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    mount(next) {
      mounted = Object.freeze({
        results: next.map(({ id, keys, slot = 'obs', role = 'final', method = 'leiden', params = {}, neededBy }) => ({
          id, method, asked: { type: `compute.${method}`, v: 1, params }, elements: keys.map(key => ({ slot, key, modality: null, role })),
          ...(neededBy === undefined ? {} : { neededBy }),
        })),
        inputs: {},
      });
      made = new Map(next.map(({ id, made: isMade = true }) => [id, isMade]));
      for (const listener of listeners) listener();
    },
  };
  api.mount(results);
  return api;
}

/** A page whose dataset has no history yet. */
const noHistory = { getCurrentHistory: () => null, subscribeCurrentHistory: () => () => {} };

/** A page's history as the results publisher follows it: `move` puts it elsewhere, `replace` puts another in its place. */
function pageHistory(active) {
  const listeners = { page: new Set(), history: new Set() };
  const of = at => ({ active: at, subscribe(listener) { listeners.history.add(listener); return () => listeners.history.delete(listener); } });
  let current = of(active);
  return {
    getCurrentHistory: () => current,
    subscribeCurrentHistory(listener) { listeners.page.add(listener); return () => listeners.page.delete(listener); },
    move(at) { Object.assign(current.active, at); for (const listener of [...listeners.history]) listener({ kind: 'moved' }); },
    replace(at) { current = of(at); for (const listener of [...listeners.page]) listener(); },
  };
}

/** A DataState with a highlight page of two groups and one user-defined field. */
function stateWithResults(pointCount = 6) {
  const state = new DataState({}, null);
  state.pointCount = pointCount;
  state.highlightArray = new Uint8Array(pointCount);
  state.categoryTransparency = new Uint8Array(pointCount).fill(1);
  state.obsData = { fields: [] };
  state.ensureHighlightPage();
  state.addHighlightDirect({ type: 'lasso', label: 'Lasso selection', cellIndices: Uint32Array.of(0, 2) });
  state.addHighlightDirect({ type: 'knn', label: 'Neighbours', cellIndices: Uint32Array.of(2, 4) });
  state.obsData.fields.push({
    key: 'annotation', kind: 'category', categories: ['B', 'T'], codes: Uint8Array.of(0, 1, 255, 0, 1, 0),
    loaded: true, _isUserDefined: true, _userDefinedId: 'user_cat_1', _fieldSource: 'obs', _operation: null,
  });
  state.obsData.fields.push({
    key: 'score', kind: 'continuous', values: Float32Array.of(0.5, NaN, 1, 2, 3, 4), loaded: true,
  });
  return state;
}

test('every result reaches the host once, in original positions, and only what changed goes again', async t => {
  const state = stateWithResults();
  // A subsample: the 6 open cells are rows 1, 3, 5, 7, 9, 11 of 12.
  const identity = createCellIdentity({ nObs: 12, kept: Uint32Array.of(1, 3, 5, 7, 9, 11) });
  const source = recordingSource();
  const results = createViewerHostResults({ history: noHistory, state, viewerHostSource: source, getCellIdentity: () => identity, computed: computedData() });
  await results.resync();
  const sent = source.sent.filter(item => item.header);
  const byId = Object.fromEntries(sent.map(item => [item.header.id, item]));
  assert.deepEqual(Object.keys(byId).sort(), ['highlight_1', 'highlight_2', 'open', 'user_cat_1', 'visible']);
  assert.deepEqual([...byId.highlight_1.cells], [1, 5]);
  assert.deepEqual([...byId.highlight_2.cells], [5, 9]);
  assert.equal(byId.highlight_2.header.meta.tool, 'knn');
  assert.deepEqual([...byId.open.cells], [1, 3, 5, 7, 9, 11]);
  assert.deepEqual([...byId.user_cat_1.cells], [1, 3, 5, 7, 9, 11]);
  assert.deepEqual([...byId.user_cat_1.values], [0, 1, 255, 0, 1, 0]);
  assert.deepEqual([...byId.visible.cells], [1, 3, 5, 7, 9, 11]);
  const inventory = source.sent.find(item => item.inventory).inventory;
  assert.equal(inventory.nObs, 12);
  assert.equal(inventory.items.length, 5);
  const revisions = sent.map(item => item.header.revision);
  assert.deepEqual(revisions, [...revisions].sort((a, b) => a - b));

  // A removed group is one removal; nothing else is sent again. The results
  // go once the changes settle, on the test's virtual clock.
  source.sent.length = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  state.removeHighlightGroup('highlight_1');
  await settle();
  t.mock.timers.runAll();
  t.mock.timers.reset();
  assert.deepEqual(source.sent.map(item => item.removed?.id ?? item.header?.id ?? 'other'), ['highlight_1']);

  // The snapshot again (the channel opened again): every result, then the inventory.
  source.sent.length = 0;
  await results.resync();
  const again = source.sent.filter(item => item.header);
  assert.equal(again.length, 4);
  assert.ok(again.every(item => !Object.hasOwn(item.header, 'requestId')), 'a result names no request (an action is answered by action_result)');
  assert.equal(source.sent.at(-1).inventory.items.length, again.length);

  // A field a session restore left unread is read in the background, then sent.
  source.sent.length = 0;
  let read = 0;
  state.obsData.fields.push({
    key: 'restored', kind: 'category', categories: ['x'], codes: null, loaded: false,
    _isUserDefined: true, _userDefinedId: 'user_cat_2', _fieldSource: 'obs', _operation: null,
  });
  state.ensureFieldLoaded = async index => {
    read += 1;
    Object.assign(state.obsData.fields[index], { codes: new Uint8Array(6), loaded: true });
  };
  state.emit('field:changed', {});
  // Sent a quiet interval after its read, itself a quiet interval after the change.
  await until(() => source.sent.some(item => item.header), 'the restored field sent');
  assert.equal(read, 1);
  assert.deepEqual(source.sent.filter(item => item.header).map(item => item.header.id), ['user_cat_2']);
  results.dispose();
});

test('a categorical result carries the colors it is shown in, in the view in focus, and goes again when they change', async () => {
  const state = stateWithResults();
  const source = recordingSource();
  const results = createViewerHostResults({ history: noHistory, state, viewerHostSource: source, getCellIdentity: () => createCellIdentity({ nObs: 6 }), computed: computedData() });
  await results.resync();
  const colorsSent = () => source.sent.filter(item => item.header?.id === 'user_cat_1').map(item => item.header.meta.colors);
  // Opened in Cellucid's own colors by position.
  assert.deepEqual(colorsSent(), [['#ff9900', '#0077c8']]);

  // A category recolored (the legend, an undo, an agent): sent again with the new colors, nothing else.
  source.sent.length = 0;
  const field = state.obsData.fields[0];
  // As `setColorForCategory` / `setCategoryStates` leave it, and say it (`colors:changed`).
  field._categoryColors = colorsOf([[1, 0.6, 0], [0, 0.5, 0.5]]);
  state.emit('colors:changed', { field });
  await until(() => source.sent.some(item => item.header), 'the recolored field sent');
  assert.deepEqual(source.sent.filter(item => item.header).map(item => item.header.id), ['user_cat_1']);
  assert.deepEqual(colorsSent(), [['#ff9900', '#008080']]);

  // The view in focus changed (`setActiveView` swaps in that view's field
  // objects, then says the visibility changed): its colors, here its palette.
  source.sent.length = 0;
  state.obsData = { fields: [{ ...field, _categoryColors: undefined, palette: [[0.2, 0.4, 0.6], [1, 1, 1]] }, state.obsData.fields[1]] };
  state.emit('visibility:changed');
  await until(() => source.sent.some(item => item.header?.id === 'user_cat_1'), 'the focused view\'s colors sent');
  assert.deepEqual(colorsSent(), [['#336699', '#ffffff']]);
  results.dispose();
});

test('a dataset whose open cells are in priority order sends its results in original positions, ascending', async () => {
  const state = stateWithResults();
  // Every cell open, in priority order: open cell i is original position openOrder[i]
  // (a store a kernel serves, or a file prepare() wrote).
  const openOrder = Uint32Array.of(4, 0, 5, 2, 1, 3);
  const source = recordingSource();
  const results = createViewerHostResults({
    history: noHistory, state, viewerHostSource: source, getCellIdentity: () => createCellIdentity({ nObs: 6, openOrder }), computed: computedData(),
  });
  await results.resync();
  const byId = Object.fromEntries(source.sent.filter(item => item.header).map(item => [item.header.id, item]));
  // Lasso on open cells 0 and 2 = original cells 4 and 5.
  assert.deepEqual([...byId.highlight_1.cells], [4, 5]);
  // Open cells 2 and 4 = original cells 5 and 1, ascending.
  assert.deepEqual([...byId.highlight_2.cells], [1, 5]);
  // Every cell open: no cell list, the values in original order.
  const codes = [0, 1, 255, 0, 1, 0];
  const want = new Array(6);
  openOrder.forEach((original, open) => { want[original] = codes[open]; });
  assert.equal(byId.user_cat_1.cells, null);
  assert.deepEqual([...byId.user_cat_1.values], want);
  results.dispose();
});

test('a subsample opened in priority order sends every result in original positions, ascending', async () => {
  const state = stateWithResults();
  // Rows 1, 3, 5, 7, 9, 11 of 12, opened in the order 11, 1, 9, 3, 7, 5.
  const identity = orderedCellIdentity({ nObs: 12, kept: [1, 3, 5, 7, 9, 11] });
  assert.deepEqual([...identity.openOrder], [11, 1, 9, 3, 7, 5]);
  const source = recordingSource();
  const results = createViewerHostResults({ history: noHistory, state, viewerHostSource: source, getCellIdentity: () => identity, computed: computedData() });
  await results.resync();
  const byId = Object.fromEntries(source.sent.filter(item => item.header).map(item => [item.header.id, item]));
  // Open cells 0, 2 = rows 11, 9; open cells 2, 4 = rows 9, 7.
  assert.deepEqual([...byId.highlight_1.cells], [9, 11]);
  assert.deepEqual([...byId.highlight_2.cells], [7, 9]);
  assert.deepEqual([...byId.open.cells], [1, 3, 5, 7, 9, 11]);
  assert.deepEqual([...byId.visible.cells], [1, 3, 5, 7, 9, 11]);
  // Codes 0, 1, 255, 0, 1, 0 of open cells 0..5 (rows 11, 1, 9, 3, 7, 5), by row.
  assert.deepEqual([...byId.user_cat_1.cells], [1, 3, 5, 7, 9, 11]);
  assert.deepEqual([...byId.user_cat_1.values], [1, 0, 0, 1, 255, 0]);
  results.dispose();
});

test('each dataset a page opens is a new epoch; another dataset publishes nothing', async t => {
  const state = stateWithResults();
  const identity = createCellIdentity({ nObs: 6 });
  const source = recordingSource();
  const results = createViewerHostResults({ history: noHistory, state, viewerHostSource: source, getCellIdentity: () => identity, computed: computedData() });
  await results.resync();
  const first = source.sent.find(item => item.inventory).inventory;
  assert.match(first.epoch, /^[0-9a-f]{16}$/);
  assert.equal(first.dataset, 'example');
  const firstResults = source.sent.filter(item => item.header);
  assert.ok(firstResults.every(item => item.header.epoch === first.epoch));
  assert.equal(Math.min(...firstResults.map(item => item.header.revision)), 1);

  // The channel opened again: the same epoch, revisions growing on.
  source.sent.length = 0;
  await results.resync();
  const reopened = source.sent.find(item => item.inventory).inventory;
  assert.equal(reopened.epoch, first.epoch);
  assert.ok(reopened.revision > first.revision);

  // The person opens another dataset in the viewer: a new epoch naming no
  // host dataset, listing nothing; no result goes while it is open.
  source.sent.length = 0;
  source.shown.dataset = null;
  await results.datasetOpened();
  assert.deepEqual(source.sent.map(item => Object.keys(item)[0]), ['inventory']);
  const foreign = source.sent[0].inventory;
  assert.notEqual(foreign.epoch, first.epoch);
  assert.equal(foreign.dataset, null);
  assert.deepEqual(foreign.items, []);
  source.sent.length = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  state.addHighlightDirect({ type: 'lasso', label: 'Elsewhere', cellIndices: Uint32Array.of(1) });
  await settle();
  t.mock.timers.runAll();
  t.mock.timers.reset();
  assert.deepEqual(source.sent, []);

  // The host's dataset again: a third epoch, every result again from revision 1.
  source.shown.dataset = 'example';
  await results.datasetOpened();
  const back = source.sent.find(item => item.inventory).inventory;
  assert.ok(![first.epoch, foreign.epoch].includes(back.epoch));
  assert.equal(back.dataset, 'example');
  const backResults = source.sent.filter(item => item.header);
  assert.equal(Math.min(...backResults.map(item => item.header.revision)), 1);
  assert.equal(back.items.length, backResults.length);
  results.dispose();
});

test('the gene sets a marker genes result and a notebook hold are results too', async () => {
  const state = stateWithResults();
  const source = recordingSource();
  const results = createViewerHostResults({
    history: noHistory, state, viewerHostSource: source, getCellIdentity: () => createCellIdentity({ nObs: 6 }), computed: computedData(),
  });
  state.getDerivedResults().replaceOwned('markers', { geneSets: [{ name: 'T', description: 'Marker genes', genes: ['CD3E', 'CD3D'] }] });
  state.getDerivedResults().upsertNotebookGeneSet({ name: 'B', description: '', genes: ['MS4A1'] });
  // A Gene signature's scores are computed columns (origin `computed`): the derived results hold no score.
  assert.throws(() => state.getDerivedResults().replaceOwned('signature', {}), { code: 'derived-result-owner' });
  await results.resync();
  const byId = Object.fromEntries(source.sent.filter(item => item.header).map(item => [item.header.id, item]));
  assert.equal(byId['markers:T'].header.meta.origin, 'markers');
  assert.deepEqual(byId['markers:T'].header.meta.genes, ['CD3E', 'CD3D']);
  assert.equal(byId.gene_set_1.header.meta.origin, 'notebook');
  results.dispose();
});

test('a gene set the person scored is a result as long as its score is, once, by identifier', async () => {
  const state = stateWithResults();
  // The var index is Ensembl; Data mapping names the genes by feature_name.
  const varData = {
    fields: [{ key: 'CD3E', path: 'var/0' }, { key: 'MS4A1', path: 'var/1' }, { key: 'INS', path: 'var/2' }],
    geneNames: { ids: ['ENSG00000198851', 'ENSG00000156738', 'ENSG00000254647'] },
  };
  state.varData = varData;
  const scored = (key, name, genes) => ({ id: key, keys: [key], method: 'score-genes', params: { gene_list: { name, genes } } });
  const computed = computedData([
    { id: 'l', keys: ['leiden'] },
    // Typed in lower case, one gene twice, one no gene of the dataset has.
    scored('T cells', 'T cells', ['cd3e', 'CD3E', 'NOPE1']),
    // The same set scored another way, under a name of its own.
    scored('T cells (UCell)', 'T cells', ['CD3E', 'NOPE1']),
    // A set scored as a notebook pushed it, and one it changed.
    scored('B', 'B', ['MS4A1']),
    scored('Beta', 'Beta', ['INS', 'MS4A1']),
    // The cell cycle's own lists are nobody's; one given is the person's.
    { id: 'c', keys: ['S_score'], method: 'score-genes-cell-cycle', params: { s_genes: null, g2m_genes: { name: 'My G2M', genes: ['INS'] } } },
  ]);
  const source = recordingSource();
  const results = createViewerHostResults({ history: noHistory, state, viewerHostSource: source, getCellIdentity: () => createCellIdentity({ nObs: 6 }), computed });
  state.getDerivedResults().upsertNotebookGeneSet({ name: 'B', description: '', genes: ['ENSG00000156738'] });
  state.getDerivedResults().upsertNotebookGeneSet({ name: 'Beta', description: '', genes: ['INS'] });
  await results.resync();
  const sets = () => source.sent.filter(item => item.header?.kind === 'geneSet').map(({ header }) => [header.id, header.meta]);
  const plain = { description: '', symbols: null };
  assert.deepEqual(sets(), [
    ['gene_set_1', { ...plain, name: 'B', genes: ['ENSG00000156738'], origin: 'notebook' }],
    ['gene_set_2', { ...plain, name: 'Beta', genes: ['ENSG00000254647'], symbols: ['INS'], origin: 'notebook' }],
    ['obs/T cells:T cells', { ...plain, name: 'T cells', genes: ['ENSG00000198851', 'NOPE1'], symbols: ['CD3E', 'NOPE1'], origin: 'computed' }],
    ['obs/Beta:Beta', { ...plain, name: 'Beta', genes: ['ENSG00000254647', 'ENSG00000156738'], symbols: ['INS', 'MS4A1'], origin: 'computed' }],
    ['obs/S_score:My G2M', { ...plain, name: 'My G2M', genes: ['ENSG00000254647'], symbols: ['INS'], origin: 'computed' }],
  ]);
  // Its score gone (Remove, an undo), the set is gone with it.
  source.sent.length = 0;
  computed.mount([{ id: 'l', keys: ['leiden'] }]);
  await results.sendNow();
  assert.deepEqual(source.sent.filter(item => item.removed?.kind === 'geneSet').map(({ removed }) => removed.id).sort(),
    ['obs/Beta:Beta', 'obs/S_score:My G2M', 'obs/T cells:T cells']);
  results.dispose();
});

test('every obs column a computation made goes as origin computed, read for it only when its values are here', async t => {
  const state = stateWithResults();
  t.mock.method(console, 'error', () => {});
  // Leiden's labels, read; a count not read yet, made here; a pseudotime not
  // in this browser; beside them the file's own `score` (stateWithResults).
  const leiden = { key: 'leiden', kind: 'category', categories: ['0', '1'], codes: Uint8Array.of(1, 0, 1, 0, 0, 1), loaded: true };
  const counts = { key: 'total_counts', kind: 'continuous', values: null, loaded: false };
  const pseudotime = { key: 'dpt_pseudotime', kind: 'continuous', values: null, loaded: false };
  state.obsData.fields.push(leiden, counts, pseudotime);
  state.adoptComputedArrays({ obs: ['leiden', 'total_counts', 'dpt_pseudotime'], obsm: [], obsp: [] });
  const computed = computedData([
    { id: 'r-leiden', keys: ['leiden'] },
    { id: 'r-qc', keys: ['total_counts'] },
    { id: 'r-dpt', keys: ['dpt_pseudotime'], made: false },
  ]);
  const reads = [];
  const failing = new Set();
  state.ensureFieldLoaded = async index => {
    const field = state.obsData.fields[index];
    reads.push(field.key);
    if (failing.has(field.key)) throw new Error('unreadable');
    Object.assign(field, field.kind === 'category'
      ? { codes: Uint8Array.of(1, 0, 1, 0, 0, 1), loaded: true }
      : { values: Float32Array.of(10, 20, 30, 40, 50, 60), loaded: true });
  };
  const source = recordingSource();
  const results = createViewerHostResults({ history: noHistory, state, viewerHostSource: source, getCellIdentity: () => createCellIdentity({ nObs: 6 }), computed });
  await results.resync();
  const sentById = () => Object.fromEntries(source.sent.filter(item => item.header).map(item => [item.header.id, item]));
  let byId = sentById();
  // The pseudotime is not in this browser: reading it would run it again, so it is not read, and the host is told why it has none.
  assert.deepEqual(reads, ['total_counts']);
  assert.deepEqual([byId['obs/dpt_pseudotime'].header.kind, byId['obs/dpt_pseudotime'].header.meta], ['unsent', { reason: 'no-values' }]);
  assert.ok(!('score' in byId) && !('obs/score' in byId));
  // Each by the key the page finds it by, as the page lists it.
  assert.deepEqual(byId['obs/leiden'].header.meta, { key: 'leiden', categories: ['0', '1'], colors: ['#ff9900', '#0077c8'], origin: 'computed' });
  assert.equal(byId['obs/leiden'].header.kind, 'categorical');
  assert.deepEqual([...byId['obs/leiden'].values], [1, 0, 1, 0, 0, 1]);
  assert.deepEqual(byId['obs/total_counts'].header.meta, { key: 'total_counts', origin: 'computed' });
  assert.deepEqual([...byId['obs/total_counts'].values], [10, 20, 30, 40, 50, 60]);

  // The page releases both columns (residency): the host keeps them; nothing is read, sent or removed.
  const quietPass = async () => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    state.emit('field:changed', {});
    await settle();
    t.mock.timers.runAll();
    t.mock.timers.reset();
  };
  source.sent.length = 0;
  Object.assign(leiden, { codes: null, loaded: false });
  Object.assign(counts, { values: null, loaded: false });
  await quietPass();
  assert.deepEqual(source.sent, []);
  assert.deepEqual(reads, ['total_counts']);

  // Renamed while released: the host holds another name, so it is read and sent again, under the same id.
  Object.assign(leiden, { key: 'clusters', _originalKey: 'leiden' });
  state.emit('field:changed', {});
  await until(() => source.sent.some(item => item.header?.id === 'obs/leiden'), 'the renamed column sent');
  assert.deepEqual(reads, ['total_counts', 'clusters']);
  assert.equal(sentById()['obs/leiden'].header.meta.key, 'clusters');

  // The count made again under its key (Replace): another result, read and sent again.
  source.sent.length = 0;
  Object.assign(leiden, { codes: null, loaded: false });
  computed.mount([{ id: 'r-leiden', keys: ['leiden'] }, { id: 'r-qc-2', keys: ['total_counts'] }, { id: 'r-dpt', keys: ['dpt_pseudotime'], made: false }]);
  await until(() => source.sent.some(item => item.header?.id === 'obs/total_counts'), 'the count made again sent');
  assert.deepEqual(reads, ['total_counts', 'clusters', 'total_counts']);
  assert.deepEqual(source.sent.filter(item => item.header).map(item => item.header.id), ['obs/total_counts']);

  // Leiden's result removed: its column leaves the page's list, and the host is told.
  source.sent.length = 0;
  state.obsData.fields.splice(state.obsData.fields.indexOf(leiden), 1);
  state.adoptComputedArrays({ obs: ['total_counts', 'dpt_pseudotime'], obsm: [], obsp: [] });
  computed.mount([{ id: 'r-qc-2', keys: ['total_counts'] }, { id: 'r-dpt', keys: ['dpt_pseudotime'], made: false }]);
  await until(() => source.sent.some(item => item.removed), 'the removal sent');
  assert.deepEqual(source.sent.map(item => item.removed?.id ?? item.header?.id), ['obs/leiden']);

  // A field whose read fails is read once, not on every pass after it: a
  // computed column and a person's own field alike.
  const genes = { key: 'n_genes_by_counts', kind: 'continuous', values: null, loaded: false };
  const restored = {
    key: 'restored', kind: 'continuous', values: null, loaded: false,
    _isUserDefined: true, _userDefinedId: 'user_obs_value_9', _fieldSource: 'obs', _operation: null, _sourceField: null,
  };
  state.obsData.fields.push(genes, restored);
  state.adoptComputedArrays({ obs: ['total_counts', 'dpt_pseudotime', 'n_genes_by_counts'], obsm: [], obsp: [] });
  failing.add('n_genes_by_counts').add('restored');
  reads.length = 0;
  computed.mount([
    { id: 'r-qc-2', keys: ['total_counts', 'n_genes_by_counts'] }, { id: 'r-dpt', keys: ['dpt_pseudotime'], made: false },
  ]);
  await until(() => reads.length === 2, 'the two reads tried');
  Object.assign(counts, { values: null, loaded: false });
  await results.resync();
  await quietPass();
  // The resync read the count released since (nothing counts as sent then), never the two that failed.
  assert.deepEqual(reads, ['n_genes_by_counts', 'restored', 'total_counts']);
  results.dispose();
});

test('what a pull does not write is named with why: a computed element that is no obs column and was asked for', async () => {
  const state = stateWithResults();
  const computed = computedData([
    { id: 'r-umap', slot: 'obsm', keys: ['X_umap'] },
    { id: 'r-umap-how', slot: 'uns', keys: ['umap'] },
    { id: 'r-pca', slot: 'obsm', keys: ['X_pca'], role: 'intermediate', neededBy: 'compute.neighbors' },
    { id: 'r-k12', slot: 'obsp', keys: ['k12_connectivities'], role: 'intermediate' },
  ]);
  const source = recordingSource();
  const results = createViewerHostResults({ history: noHistory, state, viewerHostSource: source, getCellIdentity: () => createCellIdentity({ nObs: 6 }), computed });
  await results.resync();
  assert.deepEqual(source.sent.filter(item => item.header?.kind === 'unsent').map(item => [item.header.id, item.header.meta.reason]), [['obsm/X_umap', 'not-obs'], ['obsp/k12_connectivities', 'not-obs']]);
  results.dispose();
});

test('the names given to columns of the dataset and to their categories are sent with the history that gives them, a computed column\'s never', async () => {
  const state = stateWithResults();
  state.obsData.fields.push({ key: 'stage', kind: 'category', categories: ['a', 'b'], codes: Uint8Array.of(0, 1, 0, 1, 0, 1), loaded: true });
  state.obsData.fields.push({ key: 'leiden', kind: 'category', categories: ['0', '1'], codes: Uint8Array.of(0, 1, 0, 1, 0, 1), loaded: true });
  state.adoptComputedArrays({ obs: ['leiden'], obsm: [], obsp: [] });
  const at = key => state.obsData.fields.findIndex(field => field.key === key);
  const history = pageHistory({ id: 't-1', headId: 's0', activeBranch: 'b0' });
  const source = recordingSource();
  const results = createViewerHostResults({
    history, state, viewerHostSource: source, getCellIdentity: () => createCellIdentity({ nObs: 6 }), computed: computedData([{ id: 'r-leiden', keys: ['leiden'] }]),
  });
  const names = () => source.sent.filter(item => item.header?.kind === 'names').map(item => item.header.meta);
  await results.resync();
  assert.deepEqual(names(), [{ history: 't-1', branch: 'b0', step: 's0', columns: [], categories: [] }], 'which history it is, before any name');

  source.sent.length = 0;
  state.renameCategory('obs', at('stage'), 0, 'early');
  state.renameField('obs', at('score'), 'depth');
  state.renameCategory('obs', at('leiden'), 0, 'T cell');
  history.move({ headId: 's3' });
  await results.sendNow();
  const given = { columns: [{ key: 'score', name: 'depth' }], categories: [{ column: 'stage', category: 'a', name: 'early' }] };
  assert.deepEqual(names(), [{ history: 't-1', branch: 'b0', step: 's3', ...given }]);

  // A step that names nothing is none of theirs; another branch, or another history, is.
  source.sent.length = 0;
  history.move({ headId: 's4' });
  await results.sendNow();
  assert.deepEqual(names(), []);
  history.move({ headId: 's5', activeBranch: 'b1' });
  await results.sendNow();
  assert.deepEqual(names().map(({ branch, step }) => [branch, step]), [['b1', 's5']]);
  source.sent.length = 0;
  history.replace({ id: 't-2', headId: 's0', activeBranch: 'b0' });
  await results.sendNow();
  assert.deepEqual(names().map(({ history: id, step }) => [id, step]), [['t-2', 's0']]);

  // Taken back: the names say so.
  source.sent.length = 0;
  state.renameCategory('obs', at('stage'), 0, 'a');
  await results.sendNow();
  assert.deepEqual(names()[0].categories, []);
  results.dispose();
});

test('a computed category nothing has shown yet is read and sent, and sendNow ends once it is', async () => {
  const state = stateWithResults();
  const computed = computedData();
  const source = recordingSource();
  const results = createViewerHostResults({ history: noHistory, state, viewerHostSource: source, getCellIdentity: () => createCellIdentity({ nObs: 6 }), computed });
  await results.resync();
  source.sent.length = 0;
  // Made and not shown: only reading it lists its categories.
  state.obsData.fields.push({ key: 'leiden_r0.5', kind: 'category', categories: null, codes: null, loaded: false });
  state.adoptComputedArrays({ obs: ['leiden_r0.5'], obsm: [], obsp: [] });
  let read = null;
  state.ensureFieldLoaded = index => new Promise(resolve => {
    read = () => resolve(Object.assign(state.obsData.fields[index], { categories: ['0', '1'], codes: Uint8Array.of(1, 0, 1, 0, 0, 1), loaded: true }));
  });
  computed.mount([{ id: 'r-leiden', keys: ['leiden_r0.5'] }]);
  let ended = false;
  const now = results.sendNow().then(() => { ended = true; });
  await settle();
  assert.equal(ended, false, 'it waits for the read');
  read();
  await now;
  const column = source.sent.find(item => item.header?.id === 'obs/leiden_r0.5');
  assert.deepEqual([column.header.kind, column.header.meta.categories, [...column.values]], ['categorical', ['0', '1'], [1, 0, 1, 0, 0, 1]]);
  results.dispose();
});

test('a gene set crosses by identifier, with the names shown beside it only when a var column names the genes', async () => {
  const state = stateWithResults();
  // The var index is Ensembl; Data mapping names the genes by feature_name.
  state.varData = {
    fields: [{ key: 'CD3E', path: 'var/0' }, { key: 'MS4A1', path: 'var/1' }],
    geneNames: { ids: ['ENSG00000198851', 'ENSG00000156738'] },
  };
  const source = recordingSource();
  const results = createViewerHostResults({ history: noHistory, state, viewerHostSource: source, getCellIdentity: () => createCellIdentity({ nObs: 6 }), computed: computedData() });
  state.getDerivedResults().upsertNotebookGeneSet({ name: 'Markers', description: '', genes: ['MS4A1', 'CD3E'] });
  await results.resync();
  const set = source.sent.find(item => item.header?.kind === 'geneSet');
  assert.deepEqual(set.header.meta.genes, ['ENSG00000156738', 'ENSG00000198851']);
  assert.deepEqual(set.header.meta.symbols, ['MS4A1', 'CD3E']);
  // Named by the var index: the identifiers alone.
  state.varData = {
    fields: [{ key: 'ENSG00000198851', path: 'var/0' }, { key: 'ENSG00000156738', path: 'var/1' }],
    geneNames: { ids: null },
  };
  state.getDerivedResults().upsertNotebookGeneSet({ name: 'Markers', description: '', genes: ['ENSG00000156738'] });
  await results.resync();
  const plain = source.sent.filter(item => item.header?.kind === 'geneSet').at(-1);
  assert.deepEqual(plain.header.meta.genes, ['ENSG00000156738']);
  assert.equal(plain.header.meta.symbols, null);
  results.dispose();
});

test('the notebook gene sets survive a session record; a repeated name is refused', () => {
  const registry = new DerivedResultsRegistry();
  registry.upsertNotebookGeneSet({ name: 'T', description: 'x', genes: ['A', 'B'] });
  registry.upsertNotebookGeneSet({ name: 'T', description: 'y', genes: ['C'] });
  assert.deepEqual(registry.toSessionRecord(), [{ name: 'T', description: 'y', genes: ['C'] }]);
  const restored = new DerivedResultsRegistry();
  restored.restoreSessionRecord(registry.toSessionRecord());
  assert.deepEqual(restored.getGeneSets().map(entry => entry.id), ['gene_set_1']);
  assert.throws(() => restored.restoreSessionRecord([{ name: 'A', description: '', genes: [] }, { name: 'A', description: '', genes: [] }]), { code: 'gene-set-name-twice' });
  assert.throws(() => registry.upsertNotebookGeneSet({ name: 'X', description: '', genes: ['A', 'A'] }), { code: 'gene-set-gene-twice' });
});

test('GMT files are written as parseGmt (and Python and R) read them', () => {
  const text = formatGmt([
    { name: 'T\tcells', description: 'markers', genes: ['CD3E', 'CD3D', 'CD3E'] },
    { name: 'B', genes: ['MS4A1'] },
    // Reads as the first one's name once cleaned: written as its own.
    { name: 'T\r\ncells', description: '', genes: ['CD2'] },
    { name: 'a  b', genes: ['X'] },
  ]);
  assert.equal(text, 'T cells\tmarkers\tCD3E\tCD3D\nB\t\tMS4A1\nT cells (2)\t\tCD2\na  b\t\tX\n');
  assert.deepEqual(parseGmt(text).map(set => set.name), ['T cells', 'B', 'T cells (2)', 'a  b']);
});

/** A fixture the web app, Python and R read alike (`scripts/shared-files.mjs`: the packages hold the same bytes). */
function sharedFixture(name) {
  return readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', name), 'utf8');
}

test('the shared GMT fixture reads as Python and R read it', () => {
  const text = sharedFixture('gene-sets.gmt');
  assert.deepEqual(parseGmt(text), [
    { name: 'T cells', description: 'markers', genes: ['CD3E', 'CD3D'] },
    { name: 'Set 2', description: '', genes: ['X'] },
    { name: 'T cells (2)', description: 'again', genes: ['CD2'] },
    { name: 'B', description: '', genes: ['MS4A1'] },
  ]);
});

test('the shared obs-column CSV fixture is the format the web app writes', () => {
  const text = sharedFixture('obs-columns.csv');
  const [header, kinds, categories] = text.split('\n');
  assert.equal(header.split(',')[0], OBS_NAME_COLUMN);
  assert.deepEqual(kinds.split(','), [KIND_ROW, 'highlight', 'categorical', 'categorical', 'continuous']);
  assert.ok(kinds.split(',').slice(1).every(kind => CSV_KINDS.includes(kind)));
  // Each categorical's categories in its field's order (not the rows'
  // order of first appearance; one no cell holds), as a JSON array of
  // strings in one CSV cell; nothing for the other kinds.
  assert.equal(categories, [
    CATEGORIES_ROW, '', csvCell(JSON.stringify(['10', '1', '0', '=SUM(1;2)', 'unused, "quoted"'])), csvCell(JSON.stringify(['False', 'True'])), '',
  ].join(','));
  // A label a spreadsheet would run is written as text there; the packages read the label.
  assert.equal(text.split('\n')[6].split(',')[2], csvCell('=SUM(1;2)'));
});

test('a field\'s CSV lists its categories as its legend does, an ordered column\'s as the file has them, a category no cell holds among them', async () => {
  const state = withExportState();
  // A trajectory's order, the reverse of the rows' first appearance, one
  // category no cell holds, and labels that are numbers and booleans.
  state.obsData.fields.push(
    { key: 'stage', kind: 'category', categories: ['Pre-endocrine', 'Progenitor', 'Endocrine', 'Unassigned'],
      codes: Uint8Array.of(2, 1, 2, 0, 1, 255), loaded: true },
    { key: 'cluster', kind: 'category', categories: [10, 2, true], codes: Uint8Array.of(1, 0, 2, 1, 0, 0), loaded: true },
  );
  const stage = await fieldCsv({ state, adapter: fakeAdapter(), fieldIndex: 2 });
  assert.equal(await stage.blob.text(), [
    'obs_name,stage',
    'kind,categorical',
    'categories,"[""Pre-endocrine"",""Progenitor"",""Endocrine"",""Unassigned""]"',
    'c0,Endocrine', '"c,1",Progenitor', 'c2,Endocrine', 'c3,Pre-endocrine', 'c4,Progenitor', 'c5,',
    '',
  ].join('\n'));
  // Written as text, as the cells write them.
  const cluster = await fieldCsv({ state, adapter: fakeAdapter(), fieldIndex: 3 });
  assert.equal((await cluster.blob.text()).split('\n')[2], 'categories,"[""10"",""2"",""true""]"');
  // As its legend lists them, once it has an order of its own.
  state.obsData.fields[2]._categoryOrder = [1, 0, 2, 3];
  assert.equal((await (await fieldCsv({ state, adapter: fakeAdapter(), fieldIndex: 2 })).blob.text()).split('\n')[2],
    'categories,"[""Progenitor"",""Pre-endocrine"",""Endocrine"",""Unassigned""]"');
  // An ordered column's order is what its categories mean: the one its legend was given is not written.
  state.obsData.fields[2].ordered = true;
  assert.equal((await (await fieldCsv({ state, adapter: fakeAdapter(), fieldIndex: 2 })).blob.text()).split('\n')[2],
    'categories,"[""Pre-endocrine"",""Progenitor"",""Endocrine"",""Unassigned""]"');
});

/** The `obsm` arrays of `fakeAdapter`'s file, by their columns. */
const OBSM_WIDTHS = Object.freeze({ X_umap: 2, X_pca: 5 });

/**
 * An adapter of the open cells: their names, two genes' rows, two `obsm`
 * arrays; names `[start, end)` of the open cells when asked.
 */
function fakeAdapter(names = ['c0', 'c,1', 'c2', 'c3', 'c4', 'c5']) {
  return {
    reads: [],
    async getObsNames({ rows = null, cells = null } = {}) {
      this.reads.push(['names', cells === null ? rows : Array.from(cells)]);
      if (cells !== null) return Array.from(cells, cell => names[cell]);
      return rows === null ? names : names.slice(rows[0], rows[1]);
    },
    // The reader's parts: genes ascending in each row; two parts.
    async readMatrixRowsOf(_path, cells, { onPart }) {
      const half = Math.ceil(cells.length / 2);
      let entries = 0;
      for (const [first, last] of [[0, half], [half, cells.length]]) {
        // Values other than 0: the reader's rows hold no stored zero.
        const rows = Array.from(cells.slice(first, last), cell => (cell % 2 === 0 ? [[0, cell + 1], [1, cell + 0.5]] : [[1, cell + 0.5]]));
        const pointers = new Float64Array(rows.length + 1);
        rows.forEach((row, i) => { pointers[i + 1] = pointers[i] + row.length; });
        const flat = rows.flat();
        entries += flat.length;
        onPart({ first, count: last - first, pointers, genes: Int32Array.from(flat, ([gene]) => gene), values: Float32Array.from(flat, ([, value]) => value) });
      }
      return { cells: cells.length, entries };
    },
    // Row-major, the value of a cell's column `cell * width + column`.
    async getObsmColumns(key, columns, { cells }) {
      this.reads.push(['obsm', Array.from(cells)]);
      const width = OBSM_WIDTHS[key];
      return Float32Array.from(Array.from(cells).flatMap(cell => columns.map(column => cell * width + column)));
    },
  };
}

function withExportState(identity = createCellIdentity({ nObs: 6 })) {
  const state = stateWithResults();
  state.cellIdentity = identity;
  state.ensureFieldLoaded = async index => state.obsData.fields[index];
  state.varData = { fields: [{ key: 'GENE_A', path: 'var/0' }, { key: 'GENE_B', path: 'var/1' }] };
  state.dataMapping = { embeddings: { enabled: [{ key: 'X_umap', columns: [0, 1] }] } };
  state.getDataMapping = () => state.dataMapping;
  state.getMappingCandidates = () => ({
    obsm: Object.entries(OBSM_WIDTHS).map(([key, width]) => ({ key, storage: 'dense', shape: [identity.nObs, width], usable: true, reason: null })),
  });
  return state;
}

test('the highlighted cells and a field export as obs-column CSV, names quoted', async () => {
  const state = withExportState();
  const adapter = fakeAdapter();
  const cells = await highlightsCsv({ state, adapter, pageId: state.getActivePageId() });
  // Every open cell, each group a declared highlight column.
  assert.equal(await cells.blob.text(), [
    'obs_name,cellucid_highlight__Page_1__Lasso_selection,cellucid_highlight__Page_1__Neighbours',
    'kind,highlight,highlight',
    'categories,,',
    'c0,true,false',
    '"c,1",false,false',
    'c2,true,true',
    'c3,false,false',
    'c4,false,true',
    'c5,false,false',
    '',
  ].join('\n'));
  const field = await fieldCsv({ state, adapter, fieldIndex: 0 });
  assert.equal(await field.blob.text(),
    'obs_name,annotation\nkind,categorical\ncategories,"[""B"",""T""]"\nc0,B\n"c,1",T\nc2,\nc3,B\nc4,T\nc5,B\n');
  const score = await fieldCsv({ state, adapter, fieldIndex: 1 });
  assert.equal(await score.blob.text(), 'obs_name,score\nkind,continuous\ncategories,\nc0,0.5\n"c,1",\nc2,1\nc3,2\nc4,3\nc5,4\n');
  assert.equal(field.filename, 'annotation.csv');
  assert.equal(csvCell('a"b'), '"a""b"');
});

test('every export lists cells ascending by original position, whatever order they are open in', async () => {
  // Every cell open in priority order: open cell i is original position openOrder[i].
  const identity = orderedCellIdentity({ nObs: 6 });
  const openOrder = [...identity.openOrder];
  assert.deepEqual(openOrder, [5, 0, 4, 1, 3, 2]);
  const state = withExportState(identity);
  const adapter = fakeAdapter(openOrder.map(p => `cell${p}`));
  // Highlight 1 holds open cells 0 and 2 (cells 5 and 4), highlight 2 open cells 2 and 4 (cells 4 and 3).
  const cells = await highlightsCsv({ state, adapter, pageId: state.getActivePageId() });
  assert.equal(await cells.blob.text(), [
    'obs_name,cellucid_highlight__Page_1__Lasso_selection,cellucid_highlight__Page_1__Neighbours',
    'kind,highlight,highlight',
    'categories,,',
    'cell0,false,false',
    'cell1,false,false',
    'cell2,false,false',
    'cell3,false,true',
    'cell4,true,true',
    'cell5,true,false',
    '',
  ].join('\n'));
  // The annotation's codes are in open order: B T - B T B for cells 5 0 4 1 3 2.
  const field = await fieldCsv({ state, adapter, fieldIndex: 0 });
  // Its categories in the field's order (B, T), not the rows' (T first).
  assert.equal(await field.blob.text(),
    'obs_name,annotation\nkind,categorical\ncategories,"[""B"",""T""]"\ncell0,T\ncell1,B\ncell2,B\ncell3,T\ncell4,\ncell5,B\n');
  const made = await highlightsH5ad({ state, adapter, pageId: state.getActivePageId() });
  const reader = await readH5ad(new Uint8Array(await made.blob.arrayBuffer()));
  assert.deepEqual(await reader.readObsNames(), ['cell3', 'cell4', 'cell5']);
  // Matrix rows follow their cells: the fake rows carry the open position + 0.5.
  const rows = await matrixRows(reader, 'X', Uint32Array.of(0, 1, 2));
  assert.deepEqual(rows.map(row => row.values.at(-1)), [4.5, 2.5, 0.5]);
  reader.close();
});

test('an .h5ad names its genes by identifier, the shown name beside it', async () => {
  const state = withExportState();
  state.varData = {
    fields: [{ key: 'CD3E', path: 'var/0' }, { key: 'MS4A1', path: 'var/1' }],
    geneNames: { ids: ['ENSG00000198851', 'ENSG00000156738'] },
  };
  const made = await highlightsH5ad({ state, adapter: fakeAdapter(), pageId: state.getActivePageId() });
  const reader = await readH5ad(new Uint8Array(await made.blob.arrayBuffer()));
  assert.deepEqual((await reader.readVarNames('X', null)).index, ['ENSG00000198851', 'ENSG00000156738']);
  reader.close();
});

async function readH5ad(bytes) {
  const file = new File([bytes], 'subset.h5ad');
  const opened = await openDatasetStore({ source: { file } }, { decodedChunkCacheBytes: 16 * MiB });
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name });
  return reader;
}

test('an .h5ad subset is read back exactly by Cellucid\'s own reader', async () => {
  const state = withExportState();
  // Beside the UMAP, two views of the principal components: the first two, and the second with the third.
  state.dataMapping.embeddings.enabled.push({ key: 'X_pca', columns: [0, 1] }, { key: 'X_pca', columns: [1, 2] });
  const made = await highlightsH5ad({ state, adapter: fakeAdapter(), pageId: state.getActivePageId() });
  assert.equal(made.cells, 3);
  const bytes = new Uint8Array(await made.blob.arrayBuffer());
  const reader = await readH5ad(bytes);
  assert.equal(reader.nObs, 3);
  assert.deepEqual((await reader.readVarNames('X', null)).index, ['GENE_A', 'GENE_B']);
  assert.deepEqual(await reader.readObsNames(), ['c0', 'c2', 'c4']);
  assert.deepEqual(reader.obsKeys, ['annotation', 'score', 'cellucid_highlight__Page_1__Lasso_selection', 'cellucid_highlight__Page_1__Neighbours']);
  const rows = await matrixRows(reader, 'X', Uint32Array.of(0, 1, 2));
  assert.deepEqual(rows.map(row => [...row.genes]), [[0, 1], [0, 1], [0, 1]]);
  assert.deepEqual(rows.map(row => [...row.values]), [[1, 0.5], [3, 2.5], [5, 4.5]]);
  const umap = await reader.readObsmColumns('X_umap', [0, 1]);
  assert.deepEqual([...umap], [0, 1, 4, 5, 8, 9]);
  // The whole array under its name, not the columns drawn: Scanpy's neighbors reads every component of `X_pca`.
  assert.deepEqual([...await reader.readObsmColumns('X_pca', [0, 1, 2, 3, 4])], [0, 1, 2, 3, 4, 10, 11, 12, 13, 14, 20, 21, 22, 23, 24]);
  reader.close();

  // anndata reads it too, where this machine has it (`helpers/anndata-copy-python.mjs`).
  if (PYTHON_SKIP !== false) return;
  const python = PYTHON;
  const folder = temporaryFolder('cellucid-h5ad-');
  const file = path.join(folder, 'subset.h5ad');
  writeFileSync(file, bytes);
  const script = [
    'import json, sys, anndata',
    'a = anndata.read_h5ad(sys.argv[1])',
    'print(json.dumps({"obs_names": list(a.obs_names), "annotation": [None if v != v else v for v in a.obs["annotation"].astype(object)],',
    ' "categories": list(a.obs["annotation"].cat.categories), "h1": [bool(v) for v in a.obs["cellucid_highlight__Page_1__Lasso_selection"]],',
    ' "X": a.X.toarray().tolist(), "var": list(a.var_names), "umap": a.obsm["X_umap"].tolist()}))',
  ].join('\n');
  const run = runChild(python, ['-c', script, file], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), {
    obs_names: ['c0', 'c2', 'c4'],
    annotation: ['B', null, 'T'],
    categories: ['B', 'T'],
    h1: [true, true, false],
    X: [[1, 0.5], [3, 2.5], [5, 4.5]],
    var: ['GENE_A', 'GENE_B'],
    umap: [[0, 1], [4, 5], [8, 9]],
  });
});

test('an .h5ad reads only the highlighted rows and keeps each categorical\'s order, label type and colors', async () => {
  const state = withExportState();
  state.obsData.fields.push(
    {
      key: 'cluster', kind: 'category', categories: [3, 10, 20], codes: Uint8Array.of(0, 1, 2, 0, 1, 2), loaded: true, ordered: true,
      _categoryColors: colorsOf([[0, 0, 1], [1, 0, 0], [0, 1, 0]]),
    },
    { key: 'flag', kind: 'category', categories: [false, true], codes: Uint8Array.of(0, 1, 0, 1, 0, 1), loaded: true },
    // Listed in another order: written in it, each cell its own category; an ordered column keeps the order it means.
    { key: 'lineage', kind: 'category', categories: ['B', 'T', 'NK'], codes: Uint8Array.of(0, 1, 2, 0, 255, 2), loaded: true, _categoryOrder: [2, 0, 1] },
  );
  state.obsData.fields.find(field => field.key === 'cluster')._categoryOrder = [2, 1, 0];
  const adapter = fakeAdapter();
  const made = await highlightsH5ad({ state, adapter, pageId: state.getActivePageId() });
  // Cells 0, 2 and 4: their names and embedding rows alone (read in the
  // stored order by the reader), never every name or row between them.
  assert.deepEqual(adapter.reads, [['names', [0, 2, 4]], ['obsm', [0, 2, 4]]]);
  const reader = await readH5ad(new Uint8Array(await made.blob.arrayBuffer()));
  const cluster = await reader.getObsField('cluster');
  assert.equal(cluster.ordered, true);
  assert.deepEqual(cluster.categories, [3, 10, 20], 'integer labels stay integers');
  assert.equal((await reader.getObsField('annotation')).ordered, false);
  assert.deepEqual((await reader.getObsField('flag')).categories, [false, true], 'boolean labels stay booleans');
  const lineage = await reader.getObsField('lineage');
  assert.deepEqual([lineage.categories, [...lineage.codes].map(code => lineage.categories[code] ?? null)], [['NK', 'B', 'T'], ['B', 'NK', null]]);
  reader.close();
  // The colors as shown, as Scanpy keeps them.
  if (PYTHON_SKIP === false) {
    const python = PYTHON;
    const folder = temporaryFolder('cellucid-k11-');
    const file = path.join(folder, 'subset.h5ad');
    writeFileSync(file, new Uint8Array(await made.blob.arrayBuffer()));
    const run = runChild(python, ['-c', [
      'import json, sys, anndata',
      'a = anndata.read_h5ad(sys.argv[1])',
      'print(json.dumps({"ordered": bool(a.obs["cluster"].cat.ordered), "cats": [int(c) for c in a.obs["cluster"].cat.categories],',
      ' "colors": list(a.uns["cluster_colors"]), "n": len(a.uns["annotation_colors"])}))',
    ].join('\n'), file], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const read = JSON.parse(run.stdout);
    assert.equal(read.ordered, true);
    assert.deepEqual(read.cats, [3, 10, 20]);
    assert.equal(read.colors[1], '#ff0000');
    assert.equal(read.n, 2);
  }
});

test('float32 values are written by their shortest text', () => {
  assert.equal(float32Text(Math.fround(0.1)), '0.1');
  assert.equal(float32Text(Math.fround(1 / 3)), '0.33333334');
  assert.equal(float32Text(2), '2');
  assert.equal(float32Text(Math.fround(1e-7)), '1e-7');
  for (const value of [0.1, 123.456, 1e30, -7.25e-12]) {
    const f = Math.fround(value);
    assert.equal(Math.fround(Number(float32Text(f))), f);
  }
});

test('an .h5ad keeps float64 fields as float64 and says which keys it renamed', async () => {
  const state = withExportState();
  state.obsData.fields.push(
    { key: '.', kind: 'continuous', values: Float64Array.of(0.1, 0.2, 0.3, 0.4, 0.5, 0.6), loaded: true },
    { key: 'a/b', kind: 'continuous', values: Float64Array.of(1, 2, 3, 4, 5, 6), loaded: true },
  );
  const made = await highlightsH5ad({ state, adapter: fakeAdapter(), pageId: state.getActivePageId() });
  assert.deepEqual(made.renamed, [{ key: '.', name: '_' }, { key: 'a/b', name: 'a_b' }]);
  const reader = await readH5ad(new Uint8Array(await made.blob.arrayBuffer()));
  assert.ok(reader.obsKeys.includes('_') && reader.obsKeys.includes('a_b'));
  reader.close();
  assert.equal(columnName('x', new Set(['x'])), 'x_2');
});

test('an attribute larger than a header message is written in dense storage, read by every reader', async () => {
  // 10,000 columns: a column-order attribute of 160 kB, past the 65,535
  // bytes one object header message holds.
  const encoding = (type, version) => ({ 'encoding-type': type, 'encoding-version': version });
  const columns = Array.from({ length: 10_000 }, (_, i) => [
    `column_${i}`, numericDataset('float32', [3], Float32Array.of(i, i + 0.5, -i), encoding('array', '0.2.0')),
  ]);
  const blob = writeHdf5(group(encoding('anndata', '0.1.0'), [
    ['obs', group({ ...encoding('dataframe', '0.2.0'), _index: '_index', 'column-order': columns.map(([name]) => name) }, [
      ['_index', stringDataset(['a', 'b', 'c'], encoding('string-array', '0.2.0'))], ...columns,
    ])],
    ['var', group({ ...encoding('dataframe', '0.2.0'), _index: '_index', 'column-order': [] }, [
      ['_index', stringDataset(['g'], encoding('string-array', '0.2.0'))],
    ])],
  ]));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const reader = await readH5ad(bytes);
  assert.equal(reader.obsKeys.length, 10_000);
  assert.equal(reader.obsKeys[9_999], 'column_9999');
  assert.deepEqual(await reader.readObsNames(), ['a', 'b', 'c']);
  reader.close();

  const folder = temporaryFolder('cellucid-dense-');
  const file = path.join(folder, 'wide.h5ad');
  writeFileSync(file, bytes);
  if (PYTHON_SKIP === false) {
    const python = PYTHON;
    const run = runChild(python, ['-c', [
      'import sys, anndata',
      'a = anndata.read_h5ad(sys.argv[1])',
      'print(a.obs.shape[1], a.obs.columns[-1], a.obs["column_9999"].tolist(), list(a.obs_names))',
    ].join('\n'), file], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.trim(), "10000 column_9999 [9999.0, 9999.5, -9999.0] ['a', 'b', 'c']");
  }
  const dump = runChild('h5dump', ['-A', '-g', '/obs', file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (dump.error === undefined) {
    assert.equal(dump.status, 0, dump.stderr);
    assert.match(dump.stdout, /DATASPACE {2}SIMPLE \{ \( 10000 \) \/ \( 10000 \) \}/);
    assert.match(dump.stdout, /"column_9999"/);
  }
});

test('the HDF5 writer writes strings past one heap collection and refuses what it cannot write', async () => {
  const many = Array.from({ length: 70_000 }, (_, i) => `cell_${i}`);
  const blob = writeHdf5(group({ 'encoding-type': 'anndata', 'encoding-version': '0.1.0' }, [
    ['obs', group({ 'encoding-type': 'dataframe', 'encoding-version': '0.2.0', _index: '_index', 'column-order': [] }, [
      ['_index', stringDataset(many, { 'encoding-type': 'string-array', 'encoding-version': '0.2.0' })],
    ])],
    ['var', group({ 'encoding-type': 'dataframe', 'encoding-version': '0.2.0', _index: '_index', 'column-order': [] }, [
      ['_index', stringDataset([], { 'encoding-type': 'string-array', 'encoding-version': '0.2.0' })],
    ])],
  ]));
  const reader = await readH5ad(new Uint8Array(await blob.arrayBuffer()));
  const names = await reader.readObsNames();
  assert.equal(names.length, 70_000);
  assert.equal(names[69_999], 'cell_69999');
  reader.close();
  assert.throws(() => numericDataset('float32', [3], new Float32Array(2)), { code: 'hdf5-write-dataset-bytes' });
  assert.throws(() => group({}, [['a/b', group()]]), { code: 'hdf5-write-link-name' });
  assert.throws(() => writeHdf5(group({ bad: 1 })), { code: 'hdf5-write-attribute-value' });
  assert.ok(booleanAttribute(true));
});

test('a column of a table a person added is sent as theirs, not as one the notebook has already, and only a later table takes its place', async t => {
  const state = stateWithResults();
  state.cellIdentity = createCellIdentity({ nObs: 6 });
  t.after(installFieldActions({ state }));
  const push = (key, values, more = {}) => getActions().dispatch('field.push', { key, kind: 'continuous', categories: null, n_obs: 6, cells: null, values: Float32Array.from(values), ...more });
  const from = { from: 'doublets.csv' };
  await push('doublet', [0, 1, NaN, 0, 1, 0], from);
  await push('fate', [0, 1, 0, 1, 0, 1]);
  await assert.rejects(push('doublet', [1, 1, 1, 1, 1, 1]), { code: 'field-name-taken' });
  await assert.rejects(push('fate', [1, 1, 1, 1, 1, 1], from), { code: 'field-name-taken' });
  await push('doublet', [1, 1, NaN, 1, 1, 1], from);
  const source = recordingSource();
  const results = createViewerHostResults({ history: noHistory, state, viewerHostSource: source, getCellIdentity: () => state.cellIdentity, computed: computedData() });
  await results.resync();
  const sent = Object.fromEntries(source.sent.filter(item => item.header?.kind === 'continuous').map(item => [item.header.meta.key, item]));
  assert.deepEqual([sent.doublet.header.meta.origin, sent.fate.header.meta.origin], ['user', 'notebook']);
  assert.deepEqual([...sent.doublet.values], [1, 1, NaN, 1, 1, 1]);
  results.dispose();
});

test('a pushed column is a field holding its own values: replaced in place, saved and restored with the session', async () => {
  // The views a state domain covers: the live view alone.
  const viewer = { getSnapshotViews: () => [] };
  const state = new DataState(viewer, null);
  state.pointCount = 4;
  state.cellIdentity = createCellIdentity({ nObs: 4 });
  state.obsData = { fields: [] };
  state.varData = { fields: [] };
  state.colorsArray = new Uint8Array(16);
  state.categoryTransparency = new Uint8Array(4).fill(1);
  state.cellVisibilityMask = new Uint8Array(4).fill(1);
  const operation = { type: 'notebook-push' };
  const made = state.upsertUserDefinedContinuousField({ key: 'score', values: Float32Array.of(1, NaN, 2, 3), operation });
  assert.equal(made.updatedInPlace, false);
  const again = state.upsertUserDefinedContinuousField({ key: 'score', values: Float32Array.of(4, 5, 6, 7), operation });
  assert.deepEqual([again.fieldId, again.updatedInPlace], [made.fieldId, true]);
  assert.deepEqual([...state.getFields()[0].values], [4, 5, 6, 7]);
  state.obsData.fields.push({ key: 'cell_type', kind: 'continuous', values: new Float32Array(4), loaded: true });
  assert.throws(
    () => state.upsertUserDefinedContinuousField({ key: 'cell_type', values: new Float32Array(4), operation }),
    { code: 'field-name-taken' }
  );

  // The field-overlays state (what the history and a session file keep)
  // holds the field with its own values, by original position.
  const value = createFieldOverlaysDomain({ state, viewer, refreshUi: () => {} }).capture();
  const [item] = value.userFields;
  assert.deepEqual(
    Object.keys(item).sort(),
    ['createdAt', 'deleted', 'id', 'key', 'kind', 'operation', 'purged', 'source', 'sourceField', 'values']
  );
  assert.deepEqual([item.id, item.key, item.kind, item.sourceField, item.operation], [made.fieldId, 'score', 'continuous', null, operation]);
  assert.equal(item.values.cells, null);
  assert.deepEqual([...item.values.values], [4, 5, 6, 7]);

  const restored = new DataState(viewer, null);
  restored.pointCount = 4;
  restored.cellIdentity = createCellIdentity({ nObs: 4 });
  restored.obsData = { fields: [] };
  restored.varData = { fields: [] };
  restored._resetViewContexts();
  const overlays = createFieldOverlaysDomain({ state: restored, viewer, refreshUi: () => {} });
  await overlays.restore(structuredClone(value));
  assert.deepEqual([...restored.getFields()[0].values], [4, 5, 6, 7]);
  assert.equal(restored.getFields()[0].loaded, true);
  assert.equal(restored.getFields()[0]._userDefinedId, made.fieldId);
  // A column of the wrong length is refused, and the field keeps its values.
  const wrong = structuredClone(value);
  wrong.userFields[0].values = { cells: null, values: new Float32Array(8) };
  await assert.rejects(overlays.restore(wrong), { code: 'cells-column-length' });
  assert.deepEqual([...restored.getFields()[0].values], [4, 5, 6, 7]);
});

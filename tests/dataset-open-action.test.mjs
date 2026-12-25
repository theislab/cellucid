/**
 * Opening a dataset by the name the person gives (`dataset.open`,
 * `datasets.list`): names resolve to a sample, a dataset of My datasets or a
 * link, and refusals say what there is; opening takes the Open data
 * controls' own paths; a whole-file download is asked about (through the
 * dispatcher's confirmer, for the agent's own opening only); the action is
 * stepless, asks only an agent's action, and is refused from a notebook.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionCatalog, defineAction, isSteplessEffect } from '../assets/js/app/actions/catalog.js';
import { ActionRefused, createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { comparableName, findDatasetName, matchByName, resolveDatasetName, resolveMyDataset } from '../assets/js/app/actions/targets/datasets.js';
import { createViewerHostCommandHandlers } from '../assets/js/app/viewer-host/command-handler.js';
import { installDatasetOpenActions, linkProblemOf } from '../assets/js/app/ui/modules/dataset-open-action.js';
import { mcpToolOf } from '../assets/js/app/agent/bridge/mcp-tools.js';
import { catalogDocument } from '../assets/js/app/actions/catalog.js';
import { wholeFileOf } from '../assets/js/data/whole-download.js';
import { resetCellSubsetRequests, takeCellSubsetRequest } from '../assets/js/data/cell-subset-policy.js';
import { cellsToOpenRequestOf } from '../assets/js/app/actions/targets/cells-to-open.js';
import { forgetSeenAddresses, isSeenAddress, noteSeenAddress, noteSeenAddressesIn } from '../assets/js/app/ui/modules/seen-addresses.js';
import { decide, DEFAULT_PERMISSIONS, PERMISSION_MODES, normalizePermissions, permissionsForAgent } from '../assets/js/app/agent/presence/permissions.js';
import { mcpToolsOf } from '../assets/js/app/agent/bridge/mcp-tools.js';
import { OpeningProgress } from '../assets/js/data/opening-progress.js';
import { setOpeningGrowth } from '../assets/js/data/opening-rest.js';
import { SignInSteps } from '../assets/js/data/sources/auth/sign-in.js';
import { TransferLog } from '../assets/js/data/transfer-log.js';
import { waitingOnPerson } from './helpers/person-wait.mjs';
import { storageSilent } from '../assets/js/utils/indexed-db-open.js';

const SAMPLES = Object.freeze([
  { id: 'suo', name: 'Developing human immune system (Suo)', cells: 560646, dimensions: [2, 3] },
  { id: 'he', name: 'Developing human lung (He)', cells: 71650, dimensions: [2] },
  { id: 'kanemaru', name: 'Developing human heart (Kanemaru)', cells: null, dimensions: null },
  { id: 'pancreas', name: 'Pancreatic endocrinogenesis (scVelo)', cells: 3696, dimensions: [2] },
]);

/** A dataset of the list, and what else it opens from (`others`). */
function entry(id, name, source, extra = {}, others = []) {
  const record = {
    id, name, source, link: null, storage: null, cells: 100, genes: 10, openCells: null,
    firstOpenedAt: 1, lastOpenedAt: 2, openCount: 1, ...extra,
  };
  return { ...record, ways: [record, ...others.flatMap(other => other.ways)] };
}

const MINE = Object.freeze([
  entry('id-lung', 'My lung atlas', { kind: 'link', dataset: 'url:x', locator: 'https://example.org/lung.h5ad' }),
  // The person's own copy of a sample, opened from a link under the sample's name (My datasets lists no sample).
  entry('id-link-he', 'Developing human lung (He)', { kind: 'link', dataset: 'he', locator: 'https://example.org/he.h5ad' }),
  entry('id-file', 'retina.h5ad', { kind: 'file', dataset: 'local:retina', name: 'retina.h5ad' }),
]);

const notALink = text => (/^(https?:\/\/|GSE\d+$)/.test(text) ? null : `Cellucid does not recognize "${text}".`);

test('a name is compared without case, spacing or punctuation, exactly first, then by its words', () => {
  assert.equal(comparableName('  Pancreatic   endocrinogenesis (scVelo) '), 'pancreatic endocrinogenesis scvelo');
  const { exact, partial } = matchByName('lung', SAMPLES, sample => [sample.id, sample.name]);
  assert.deepEqual(exact, []);
  assert.deepEqual(partial.map(sample => sample.id), ['he']);
  assert.deepEqual(matchByName('SUO', SAMPLES, sample => [sample.id, sample.name]).exact.map(sample => sample.id), ['suo']);
  assert.deepEqual(matchByName('', SAMPLES, sample => [sample.name]), { exact: [], partial: [] });
});

test('a sample resolves by its id or name; a dataset of My datasets named as a sample is another dataset', () => {
  const where = { kind: 'any', samples: SAMPLES, mine: MINE, linkProblem: notALink };
  assert.equal(resolveDatasetName('pancreas', where).sample.id, 'pancreas');
  assert.equal(resolveDatasetName('Pancreatic endocrinogenesis (scVelo)', where).sample.id, 'pancreas');
  // "Developing human lung (He)" names the sample and the person's own link: both are named, and the kind chooses.
  assert.throws(() => resolveDatasetName('developing human lung (he)', where), { code: 'ambiguous-dataset' });
  assert.equal(resolveDatasetName('developing human lung (he)', { ...where, kind: 'sample' }).sample.id, 'he');
  assert.equal(resolveDatasetName('developing human lung (he)', { ...where, kind: 'my-datasets' }).entry.id, 'id-link-he');
  assert.equal(resolveDatasetName('heart', where).sample.id, 'kanemaru');
  assert.equal(resolveDatasetName('My lung atlas', where).entry.id, 'id-lung');
  assert.equal(resolveDatasetName('retina.h5ad', { ...where, kind: 'my-datasets' }).entry.id, 'id-file');
});

test('a name several datasets match is refused naming them; one nothing matches is tried as a link', () => {
  const where = { kind: 'any', samples: SAMPLES, mine: MINE, linkProblem: notALink };
  assert.throws(() => resolveDatasetName('developing human', where), error => error.code === 'ambiguous-dataset'
    && ['Developing human immune system (Suo)', 'Developing human lung (He)', 'Developing human heart (Kanemaru)'].every(name => error.message.includes(`"${name}"`)));
  // "lung" is a sample's word and a My datasets entry's: both named, and how to choose.
  assert.throws(() => resolveDatasetName('lung', where), error => error.code === 'ambiguous-dataset'
    && ['"Developing human lung (He)"', '"My lung atlas"', 'kind "sample" or "my-datasets"'].every(said => error.message.includes(said)));
  assert.deepEqual(resolveDatasetName('GSE123456', where), { kind: 'link', value: 'GSE123456' });
  // A web address is a link whatever names it holds.
  assert.deepEqual(resolveDatasetName('https://example.org/pancreas.h5ad', where), { kind: 'link', value: 'https://example.org/pancreas.h5ad' });
  assert.throws(() => resolveDatasetName('zebrafish', where), error => error.code === 'no-such-dataset'
    && ['"zebrafish"', '"Pancreatic endocrinogenesis (scVelo)"', '"My lung atlas"', '"retina.h5ad"'].every(name => error.message.includes(name)));
});

test('a kind narrows where the name is looked for, and says what there is there', () => {
  const where = { samples: SAMPLES, mine: MINE, linkProblem: notALink };
  assert.throws(() => resolveDatasetName('My lung atlas', { ...where, kind: 'sample' }), error => error.code === 'no-such-dataset' && error.message.includes(SAMPLES[0].name));
  assert.throws(() => resolveDatasetName('pancreas', { ...where, kind: 'my-datasets' }), error => error.code === 'no-such-dataset'
    && ['"My lung atlas"', '"retina.h5ad"'].every(name => error.message.includes(name)));
  assert.throws(() => resolveDatasetName('x', { ...where, mine: [], kind: 'my-datasets' }), { code: 'no-such-dataset' });
  // A link the link box would not take is refused as the link box refuses it.
  assert.throws(() => resolveDatasetName('pancreas', { ...where, kind: 'link' }), { code: 'dataset-address-unknown' });
  assert.throws(() => resolveDatasetName('ftp://example.org/pancreas.h5ad', { ...where, kind: 'any' }), { code: 'dataset-address-unknown' });
  assert.deepEqual(resolveDatasetName('GSE1', { ...where, kind: 'link' }), { kind: 'link', value: 'GSE1' });
  // An action on My datasets itself (my-datasets.forget) looks there alone, by the same rules.
  assert.equal(resolveMyDataset('atlas', MINE, 'my-datasets.forget').id, 'id-lung');
  assert.throws(() => resolveMyDataset('lung', MINE, 'my-datasets.forget'), { code: 'ambiguous-dataset', type: 'my-datasets.forget' });
  assert.throws(() => resolveMyDataset('pancreas', MINE, 'my-datasets.forget'), { code: 'no-such-dataset', type: 'my-datasets.forget' });
});

test('a path the page\'s host reads is the file there before anything of that name, and any other name is a file only when nothing else has it', async () => {
  const where = { kind: 'any', samples: SAMPLES, mine: MINE, linkProblem: notALink };
  const there = name => ({ name, url: 'http://127.0.0.1:9001' });
  const file = name => ({ kind: 'file', ...there(name) });
  // Written as a path: from a folder, or with a dataset file's ending (also one of My datasets' names).
  for (const name of ['refs/trial.h5ad', '~/trial.h5ad', 'C:\\data\\trial.h5ad', 'retina.h5ad', 'atlas.zarr']) {
    assert.deepEqual(resolveDatasetName(name, { ...where, file: there('it') }), file('it'), name);
  }
  // A folder of a sample's name is not the sample; one of no other name is found.
  assert.equal(resolveDatasetName('pancreas', { ...where, file: there('pancreas') }).kind, 'sample');
  assert.deepEqual(resolveDatasetName('outs', { ...where, file: there('outs') }), file('outs'));
  // Refused by the host: in its words where a path was meant, else in the page's.
  const refused = { refused: 'There is no file or folder there.' };
  assert.throws(() => resolveDatasetName('/data/x.h5ad', { ...where, file: refused }), { code: 'dataset-path-refused' });
  assert.throws(() => resolveDatasetName('zebrafish', { ...where, file: refused }), { code: 'no-such-dataset' });
  assert.deepEqual(resolveDatasetName('GSE1', { ...where, file: refused }), { kind: 'link', value: 'GSE1' });
  // A file's place in a folder that is not there is no file of a GitHub repository, as the link box reads it.
  const anyLink = { ...where, linkProblem: () => null };
  assert.throws(() => resolveDatasetName('atlases/x.h5ad', { ...anyLink, file: refused }), { code: 'dataset-path-refused' });
  for (const link of ['example.org/x.h5ad', 'theislab/data', '10.1038/s41586-024']) assert.equal(resolveDatasetName(link, { ...anyLink, file: refused }).kind, 'link', link);
  assert.equal(resolveDatasetName('atlases/x.h5ad', anyLink).kind, 'link', 'a page whose host reads no paths');

  // Asked only of a name that may be a path, and the lists only for one that may be in them.
  const asked = [];
  const find = (name, kind = 'any', answers = {}) => {
    asked.length = 0;
    const list = (what, listed) => async () => { asked.push(what); return listed; };
    return findDatasetName(name, { kind, samples: list('samples', SAMPLES), mine: list('mine', MINE), linkProblem: notALink,
      atPath: async text => { asked.push(`path ${text}`); return text === 'refs/trial.h5ad' ? there('refs/trial.h5ad') : null; }, ...answers });
  };
  assert.equal((await find('refs/trial.h5ad')).target.kind, 'file');
  assert.deepEqual(asked, ['path refs/trial.h5ad', 'mine']);
  assert.equal((await find('https://example.org/x.h5ad')).target.kind, 'link');
  assert.deepEqual(asked, ['mine']);
  assert.equal((await find('pancreas', 'sample')).target.kind, 'sample');
  assert.deepEqual(asked, ['samples']);
  assert.equal((await find('My lung atlas', 'my-datasets')).target.kind, 'my-datasets');
  assert.deepEqual(asked, ['mine']);
  // The samples cannot be read: what is found without them is; for another name, that is what is said.
  const samples = async () => { throw Object.assign(new Error('The samples could not be read'), { code: 'samples-unread' }); };
  for (const name of ['My lung atlas', 'GSE1', 'refs/trial.h5ad']) assert.notEqual((await find(name, 'any', { samples })).target.kind, 'sample');
  for (const name of ['pancreas', 'atlas']) await assert.rejects(find(name, 'any', { samples }), { code: 'samples-unread' }, name);
});

test('the link box decides what is a link: an accession and a web address are, a word is not', () => {
  assert.equal(linkProblemOf('GSE123456'), null);
  assert.equal(linkProblemOf('https://example.org/data.h5ad'), null);
  assert.equal(linkProblemOf('localhost:8765'), null);
  assert.match(linkProblemOf('zebrafish'), /does not recognize "zebrafish"/);
  assert.match(linkProblemOf('localhost:99999'), /is not a port/);
});

test('opening a dataset is stepless, asks only once its cost is known, and is a destructive tool for agents', () => {
  const definition = getActionCatalog().get('dataset.open');
  assert.equal(definition.effect, 'dataset');
  assert.ok(isSteplessEffect('dataset'));
  assert.deepEqual(definition.touches, []);
  assert.equal(definition.confirm, 'large-download');
  assert.equal(definition.confirmAt, 'handler');
  const document = catalogDocument(getActionCatalog());
  const tool = mcpToolOf(document.actions.find(action => action.type === 'dataset.open'));
  assert.equal(tool.name, 'dataset_open');
  assert.deepEqual(tool.annotations, {
    title: 'Open a dataset', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true,
  });
  // Whether the download is asked is the person's setting, told apart.
  assert.match(tool.description, /Replaces the open dataset, whose history stays kept in this browser \(Undo does not bring it back\); records no step\.$/);
  const list = mcpToolOf(document.actions.find(action => action.type === 'datasets.list'));
  assert.equal(list.annotations.readOnlyHint, true);
  assert.throws(() => defineAction({ ...definition, confirm: null, confirmAt: 'handler' }), { code: 'action-confirm-at-nothing' });
  assert.throws(() => defineAction({ ...definition, confirmAt: 'later' }), { code: 'action-confirm-at' });
});

/** A dispatcher over one stepless action that asks from its handler, and one that asks before it runs. */
function askingDispatcher(handler) {
  const catalog = createActionCatalog([
    defineAction({
      type: 'thing.open', title: 'Open a thing', summary: 'Opens a thing.', group: 'Things',
      params: { type: 'object', additionalProperties: false, properties: {} },
      reads: [], effect: 'dataset', confirm: 'large-download', confirmAt: 'handler', result: { type: 'object', additionalProperties: false, properties: {} },
      describe: () => 'Opened a thing', code: () => 'open_thing()',
    }),
    defineAction({
      type: 'thing.read', title: 'Read a thing', summary: 'Reads a thing.', group: 'Things',
      params: { type: 'object', additionalProperties: false, properties: {} },
      reads: [], effect: 'read', result: { type: 'object', additionalProperties: false, properties: {} },
      describe: () => 'Read a thing', code: () => 'read_thing()',
    }),
  ]);
  const dispatcher = createActionDispatcher({ catalog });
  dispatcher.provide('thing.open', handler);
  dispatcher.provide('thing.read', (_params, ctx) => ctx.confirm('never'));
  return dispatcher;
}

test('a handler asks the person through the confirmer with what it costs; only an agent\'s action is asked', async () => {
  const asked = [];
  let answer = true;
  const dispatcher = askingDispatcher(async (_params, { confirm }) => {
    await confirm('It downloads 2 GB.');
    return { opened: true };
  });
  // The confirmer is asked at the start (as of every change of an agent: the
  // person's permissions), then by the handler about what it costs.
  dispatcher.setConfirmer(request => {
    asked.push({ type: request.definition.type, stage: request.stage, confirm: request.confirm, detail: request.detail, agent: request.meta.agent });
    return request.stage === 'start' ? true : answer;
  });
  assert.deepEqual((await dispatcher.dispatch('thing.open', {}, { origin: 'agent', agent: 'Claude' })), { outcome: { opened: true }, step: null, unrecorded: null });
  assert.deepEqual(asked, [
    { type: 'thing.open', stage: 'start', confirm: null, detail: null, agent: 'Claude' },
    { type: 'thing.open', stage: 'handler', confirm: 'large-download', detail: 'It downloads 2 GB.', agent: 'Claude' },
  ]);
  // The person, a notebook, a session: nobody to ask.
  await dispatcher.dispatch('thing.open', {}, { origin: 'user' });
  await dispatcher.dispatch('thing.open', {}, { origin: 'host', host: 'python' });
  assert.equal(asked.length, 2);
  answer = false;
  await assert.rejects(dispatcher.dispatch('thing.open', {}, { origin: 'agent', agent: 'ChatGPT' }),
    { code: 'action-declined' });
  // An action whose definition asks nothing cannot ask from its handler.
  await assert.rejects(dispatcher.dispatch('thing.read', {}, { origin: 'agent', agent: 'Claude' }), { code: 'action-confirm-undeclared' });
});

test('a notebook does not open datasets in its viewer: the action is refused with what to do instead', async () => {
  const dispatched = [];
  const actions = {
    catalog: getActionCatalog(),
    dispatch: async (...args) => { dispatched.push(args); return { outcome: null, step: null }; },
  };
  for (const [runtime, name, how] of [
    ['jupyter', 'the notebook', /Python shows another dataset with show_anndata\(\) or serve_anndata\(\)\.$/],
    ['cellucid-serve', 'the "cellucid serve" command', /Python shows another dataset with show_anndata\(\) or serve_anndata\(\)\.$/],
    ['r', 'the R session', /R shows another dataset with cellucid_view\(\)\.$/],
  ]) {
    const { handleAction } = createViewerHostCommandHandlers({
      getShownHostDataset: () => 'served', getHostRuntime: () => runtime, actions,
      loadSession: async () => { throw new Error('No session is loaded here.'); },
      replaySession: async () => { throw new Error('No session is replayed here.'); },
    });
    await assert.rejects(handleAction({ action: 'dataset.open', params: { name: 'pancreas' } }),
      { code: 'host-action-not-carried' });
  }
  assert.equal(dispatched.length, 0);
});

/** Two saved states of the sample, one of them the history shown. */
const SAVED_STATES = [{ dataset: { ids: ['pancreas'] } }, { dataset: { ids: ['pancreas'] }, current: true }];

/** The Open data controls, a data source manager, an opening progress and the page's lists, all fake. */
function page({ current = null, mine = MINE, listSaved = undefined, listKept = async () => [], granted = true, kept = true, saved = null, catalog: failing = null, host = null, session = null } = {}) {
  const calls = [];
  const listeners = new Set();
  let snapshot = null;
  let nextId = 1;
  const opening = {
    snapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    cancel() { calls.push(['cancel']); },
    begin(state = 'running') {
      snapshot = { id: `o${nextId++}`, state, summary: null, message: null, error: null };
      for (const listener of listeners) listener(snapshot);
      return snapshot;
    },
    end(state, message = null, error = null) {
      snapshot = { ...snapshot, state, message, error };
      for (const listener of listeners) listener(snapshot);
    },
  };
  let shown = current;
  const changes = new Set();
  // The catalog cannot be read while `failing` says why; asked again (`refresh`), it is.
  const samples = {
        isAvailable: async () => { if (failing !== null) throw failing; return true; },
        refresh() { calls.push(['refresh']); failing = null; },
        listDatasets: async () => SAMPLES.map(({ id, name, cells, dimensions }) => ({ id, name, description: '', stats: { n_cells: cells, n_genes: null }, dimensions })),
  };
  const dataSourceManager = {
    sampleSource: () => samples,
    getSource: type => (type === 'link' ? { getConnectionInfo: () => ({ locator: shown?.locator ?? null }) } : type === 'jupyter' ? host : null),
    onDatasetChange: listener => { changes.add(listener); },
    offDatasetChange: listener => { changes.delete(listener); },
    getCurrentSourceType: () => shown?.sourceType ?? null,
    getCurrentDatasetId: () => shown?.id ?? null,
    getCurrentIdentityId: () => shown?.identity ?? null,
    getCurrentMetadata: () => (shown === null ? null : { name: shown.name, stats: { n_cells: shown.cells, n_genes: 7 } }),
  };
  const show = (sourceType, id, name, identity = id, locator = null) => {
    shown = { sourceType, id, name, identity, cells: 50, locator };
    for (const listener of changes) listener();
  };
  let onOpening = () => true;
  const datasetControls = {
    async openDatasetSource(record) {
      calls.push(['source', record]);
      opening.begin();
      const ok = await onOpening(record);
      if (ok) {
        show(record.kind === 'sample' ? 'local-demo' : record.kind, record.dataset, record.kind === 'sample' ? SAMPLES.find(s => s.id === record.dataset).name : 'opened');
        opening.end('done');
      }
      return ok;
    },
    async openTypedAddress(text) {
      calls.push(['address', text]);
      opening.begin();
      const ok = await onOpening({ kind: 'link', locator: text });
      if (ok) {
        show('link', 'url:x', 'Linked data', 'url:x', text);
        opening.end('done');
      }
      return { shown: ok, problem: null };
    },
    keptLocalFile: async () => {
      if (kept === 'unread') throw Object.assign(new Error('No answer yet.'), { details: { reopen: 'unread' } });
      return kept ? { name: 'retina.h5ad', kind: 'file', granted } : null;
    },
    async reopenLocalFile(id) { calls.push(['file', id]); show('local-user', id, 'retina.h5ad', 'id-file'); return true; },
  };
  const state = { get pointCount() { return shown?.cells ?? 0; } };
  const catalog = getActionCatalog();
  const dispatcher = createActionDispatcher({ catalog });
  const remove = installDatasetOpenActions({
    actions: dispatcher, dataSourceManager, state, datasetControls,
    listMine: async () => (mine instanceof Error ? Promise.reject(mine) : mine),
    listSaved: listSaved ?? (async () => SAVED_STATES), listKept,
    listOfShown: listSaved ?? (async () => SAVED_STATES.filter(each => each.dataset.ids.includes(shown?.identity))),
    opening,
    openSessionAddress: async (address, options) => {
      calls.push(['session', address]);
      return session(address, options);
    },
    savedHistories: () => (saved === null ? null : saved({ datasetControls, calls })),
  });
  return { dispatcher, calls, opening, remove, mine, set onOpening(fn) { onOpening = fn; } };
}

test('a sample opens through the sample list\'s own path and answers what is open now', async t => {
  const p = page();
  t.after(p.remove);
  const { outcome, step } = await p.dispatcher.dispatch('dataset.open', { name: 'pancreas' }, { origin: 'agent', agent: 'Claude' });
  assert.equal(step, null);
  assert.deepEqual(p.calls, [['source', { kind: 'sample', dataset: 'pancreas' }]]);
  assert.deepEqual(outcome, {
    name: 'Pancreatic endocrinogenesis (scVelo)', kind: 'sample', cells: 50, opening: null, total_cells: 50, genes: 7, saved_states: 1, already_open: false,
  });
  // A large one is on screen while the rest of its cells are read: the answer says how many are to come.
  setOpeningGrowth({ to: 400, stopped: null });
  t.after(() => setOpeningGrowth(null));
  const large = await p.dispatcher.dispatch('dataset.open', { name: 'pancreas' }, { origin: 'agent', agent: 'Claude' });
  assert.deepEqual([large.outcome.cells, large.outcome.opening], [50, { to: 400, stopped: null }]);
  // Open already: nothing is opened again, its history goes on.
  const again = await p.dispatcher.dispatch('dataset.open', { name: 'Pancreatic endocrinogenesis (scVelo)' }, { origin: 'agent', agent: 'Claude' });
  assert.equal(again.outcome.already_open, true);
  assert.equal(p.calls.length, 1);
});

test('while the browser\'s storage gives no answer an agent is told that, never that there are no datasets of the person\'s', async t => {
  const silent = Object.assign(new Error('no answer yet'), { code: 'storage-silent' });
  const agent = { origin: 'agent', agent: 'Claude' };
  const p = page({ mine: silent });
  await assert.rejects(p.dispatcher.dispatch('datasets.list', {}, agent), { code: 'my-datasets-unread' });
  // A name only My datasets could know, and one a sample's only resembles (a dataset of the person's may be called it).
  for (const [name, kind] of [['My lung atlas', 'any'], ['endocrinogenesis', 'any'], ['pancreas', 'my-datasets']]) {
    await assert.rejects(p.dispatcher.dispatch('dataset.open', { name, kind }, agent), { code: 'my-datasets-unread' }, `${name}, ${kind}`);
  }
  assert.deepEqual(p.calls, []);
  // A sample by its own name needs no list.
  await p.dispatcher.dispatch('dataset.open', { name: 'pancreas' }, agent);
  assert.deepEqual(p.calls, [['source', { kind: 'sample', dataset: 'pancreas' }]]);
  p.remove();

  // What is kept of each is not known then either.
  const unkept = page({ listKept: async () => null });
  assert.deepEqual((await unkept.dispatcher.dispatch('datasets.list', {}, agent)).outcome.my_datasets.map(each => each.kept_bytes), MINE.map(() => null));
  unkept.remove();

  // Saved states: the silence is said too; a browser that refuses them keeps none, and an opening never fails for them.
  const unlisted = page({ listSaved: async () => { throw silent; } });
  await assert.rejects(unlisted.dispatcher.dispatch('datasets.list', {}, agent), { code: 'saved-states-unread' });
  assert.equal((await unlisted.dispatcher.dispatch('dataset.open', { name: 'pancreas' }, agent)).outcome.saved_states, null);
  unlisted.remove();
  const refused = page({ listSaved: async () => { throw new Error('refused'); } });
  t.after(refused.remove);
  const { outcome } = await refused.dispatcher.dispatch('datasets.list', {}, agent);
  assert.deepEqual(outcome.my_datasets.map(each => [each.saved_states, each.kept_bytes]), MINE.map(() => [0, 0]));
  assert.equal((await refused.dispatcher.dispatch('dataset.open', { name: 'pancreas' }, agent)).outcome.saved_states, 0);
});

test('a path the host reads opens as a Cellucid server does, and nobody is asked of a link', async t => {
  const p = page({ host: { datasetAt: async name => ({ name, url: 'http://127.0.0.1:9001' }) } });
  t.after(p.remove);
  p.dispatcher.setConfirmer(({ confirm }) => confirm !== 'unseen-link');
  const { outcome } = await p.dispatcher.dispatch('dataset.open', { name: 'refs/trial.h5ad' }, { origin: 'agent', agent: 'Claude' });
  assert.deepEqual(p.calls, [['address', 'http://127.0.0.1:9001']]);
  assert.equal(outcome.already_open, false);
});

test('samples that cannot be read are said so in the list, and are asked for again the next time', async t => {
  const p = page({ catalog: new Error('no route to the host') });
  t.after(p.remove);
  const list = async () => (await p.dispatcher.dispatch('datasets.list', {}, { origin: 'agent', agent: 'Claude' })).outcome;
  const first = await list();
  assert.deepEqual([first.samples, first.my_datasets.length], [[], MINE.length]);
  assert.match(first.samples_unread, /no route to the host/);
  const second = await list();
  assert.deepEqual([second.samples.length, 'samples_unread' in second, p.calls], [SAMPLES.length, false, [['refresh']]]);
});

test('a dataset of My datasets opens as its menu opens it; a file only where the browser lets the page read it', async t => {
  const p = page();
  await p.dispatcher.dispatch('dataset.open', { name: 'My lung atlas' }, { origin: 'agent', agent: 'Claude' });
  assert.deepEqual(p.calls.at(-1), ['source', MINE[0].source]);
  const opened = await p.dispatcher.dispatch('dataset.open', { name: 'retina.h5ad' }, { origin: 'agent', agent: 'Claude' });
  assert.deepEqual(p.calls.at(-1), ['file', 'local:retina']);
  assert.equal(opened.outcome.kind, 'file');

  p.remove();

  const notGranted = page({ granted: false });
  await assert.rejects(notGranted.dispatcher.dispatch('dataset.open', { name: 'retina.h5ad' }, { origin: 'agent', agent: 'Claude' }),
    { code: 'dataset-file-person-only' });
  notGranted.remove();
  // Opened from an address too, it opens from there, by either name; and it is open whichever place it was opened from.
  const both = page({ granted: false, mine: [entry('id-file', 'retina.h5ad', MINE[2].source, {}, [entry('id-lung', 'Retina atlas', MINE[0].source)])] });
  const listedBoth = await both.dispatcher.dispatch('datasets.list', {}, { origin: 'agent', agent: 'Claude' });
  assert.deepEqual(listedBoth.outcome.my_datasets.map(each => [each.name, each.agent_can_open]), [['retina.h5ad', true]]);
  await both.dispatcher.dispatch('dataset.open', { name: 'retina.h5ad' }, { origin: 'agent', agent: 'Claude' });
  assert.deepEqual(both.calls.at(-1), ['source', MINE[0].source]);
  both.remove();
  const open = page({ mine: both.mine, current: { sourceType: 'link', id: 'url:x', name: 'Retina atlas', identity: 'id-lung', cells: 9 } });
  assert.equal((await open.dispatcher.dispatch('dataset.open', { name: 'Retina atlas' }, { origin: 'agent', agent: 'Claude' })).outcome.already_open, true);
  open.remove();
  const unread = page({ kept: 'unread' });
  await assert.rejects(unread.dispatcher.dispatch('dataset.open', { name: 'retina.h5ad' }, { origin: 'agent', agent: 'Claude' }),
    { code: 'dataset-file-unread' }, 'a storage that gives no answer has not said that the file is gone');
  const { outcome: { my_datasets: listed } } = await unread.dispatcher.dispatch('datasets.list', {}, { origin: 'agent', agent: 'Claude' });
  assert.deepEqual(listed.filter(each => each.kind === 'file').map(each => each.agent_can_open), [null], 'nor whether an agent can open it');
  unread.remove();
  // One place unread keeps no other from being opened.
  const elsewhere = page({ kept: 'unread', mine: both.mine });
  assert.deepEqual((await elsewhere.dispatcher.dispatch('datasets.list', {}, { origin: 'agent', agent: 'Claude' })).outcome.my_datasets.map(each => each.agent_can_open), [true]);
  await elsewhere.dispatcher.dispatch('dataset.open', { name: 'retina.h5ad' }, { origin: 'agent', agent: 'Claude' });
  assert.deepEqual(elsewhere.calls.at(-1), ['source', MINE[0].source]);
  elsewhere.remove();
  const gone = page({ kept: false });
  t.after(gone.remove);
  await assert.rejects(gone.dispatcher.dispatch('dataset.open', { name: 'retina.h5ad' }, { origin: 'agent', agent: 'Claude' }),
    { code: 'dataset-file-not-held' });
  assert.equal(notGranted.calls.length + unread.calls.length + gone.calls.length, 0);
});

test('a session opens by its address as the address bar opens it: an address not seen is asked about first, and what waits for the person is told', async t => {
  const answer = { outcome: 'shown', waits: null, notRestored: null, name: 'islets', dataset: 'Pancreas (4 cells)', problem: null };
  let answered = answer;
  const p = page({ session: async () => answered });
  t.after(p.remove);
  const asked = [];
  let allowed = false;
  p.dispatcher.setConfirmer(({ confirm, detail }) => { if (confirm === null) return true; asked.push([confirm, detail]); return allowed; });
  const open = session => p.dispatcher.dispatch('session.open', { session }, { origin: 'agent', agent: 'Claude' });
  await assert.rejects(open('https://example.org/a.cellucid-session'), { code: 'action-declined' });
  assert.deepEqual([asked.length, asked[0][0], p.calls.length], [1, 'unseen-link', 0]);
  assert.ok(asked[0][1].includes('https://example.org/a.cellucid-session'));
  allowed = true;
  assert.deepEqual((await open('https://example.org/a.cellucid-session')).outcome,
    { session: 'islets', dataset: 'Pancreas (4 cells)', shown: true, waits_for: null, not_restored: null });
  answered = { ...answer, outcome: 'waiting', waits: 'Open your copy of its data' };
  const { outcome } = await open('https://example.org/a.cellucid-session');
  assert.deepEqual([outcome.shown, outcome.waits_for], [false, 'Open your copy of its data']);
  // Why it could not be read is the person's own sentence.
  answered = { ...answer, outcome: 'none', problem: 'The session could not be read.' };
  await assert.rejects(open('https://example.org/a.cellucid-session'), { code: 'session-address-unread', message: 'The session could not be read.' });
  for (const address of ['8765', 'http://localhost:8765']) await assert.rejects(open(address), { code: 'session-address-unknown' }, address);
});

test('a link opens as the address bar opens it; its failure is the opening\'s own sentence', async t => {
  const p = page();
  t.after(p.remove);
  // The person allows the links the agent names (asked: they were not seen in this tab).
  p.dispatcher.setConfirmer(() => true);
  const { outcome } = await p.dispatcher.dispatch('dataset.open', { name: 'GSE123456' }, { origin: 'agent', agent: 'Claude' });
  assert.deepEqual(p.calls, [['address', 'GSE123456']]);
  assert.equal(outcome.kind, 'link');
  p.onOpening = () => {
    p.opening.end('failed', 'The file is not one Cellucid reads.');
    return false;
  };
  await assert.rejects(p.dispatcher.dispatch('dataset.open', { name: 'https://example.org/x.txt' }, { origin: 'agent', agent: 'Claude' }),
    { code: 'dataset-open-failed' });
  // A failure shown on the dataset's own card ends the opening with nothing to say there, and is this answer's reason.
  p.onOpening = () => {
    p.opening.end('dismissed', null, Object.assign(new Error('its reader stopped'), { code: 'reader-stopped' }));
    return false;
  };
  await assert.rejects(p.dispatcher.dispatch('dataset.open', { name: 'https://example.org/x.txt' }, { origin: 'agent', agent: 'Claude' }),
    error => error.code === 'dataset-open-failed' && error.message.includes('its reader stopped'));
  p.onOpening = () => {
    p.opening.end('cancelled');
    return false;
  };
  await assert.rejects(p.dispatcher.dispatch('dataset.open', { name: 'pancreas', kind: 'sample' }, { origin: 'agent', agent: 'Claude' }),
    { code: 'dataset-open-canceled' });
});

test('a count or fraction opens that subsample at once, read once, as cells.open takes it; the tab\'s choice stays', async t => {
  resetCellSubsetRequests();
  const p = page();
  t.after(() => { p.remove(); resetCellSubsetRequests(); });
  // What each opening takes as its reader would (`anndata-reader-client.js`).
  const taken = [];
  p.onOpening = () => { taken.push(takeCellSubsetRequest()); return true; };
  const { outcome } = await p.dispatcher.dispatch('dataset.open', { name: 'suo', fraction: 0.1 }, { origin: 'agent', agent: 'Claude' });
  assert.equal(outcome.already_open, false);
  assert.deepEqual(p.calls, [['source', { kind: 'sample', dataset: 'suo' }]]);
  assert.deepEqual(taken, [{ mode: 'subsample', fraction: 0.1, strict: true }]);
  // An exact count with its method; a stratified one with its field; a fraction of 1 is every cell.
  await p.dispatcher.dispatch('dataset.open', { name: 'he', count: 5000, method: 'blocks', seed: 7 }, { origin: 'agent', agent: 'Claude' });
  await p.dispatcher.dispatch('dataset.open', { name: 'My lung atlas', count: 200, method: 'stratified', field: 'cell_type', allocation: 'balanced' }, { origin: 'agent', agent: 'Claude' });
  await p.dispatcher.dispatch('dataset.open', { name: 'heart', fraction: 1 }, { origin: 'agent', agent: 'Claude' });
  assert.deepEqual(taken.slice(1), [
    { mode: 'subsample', method: 'blocks', seed: 7, k: 5000, strict: true },
    { mode: 'subsample', method: 'stratified', field: 'cell_type', allocation: 'balanced', k: 200, strict: true },
    { mode: 'all' },
  ]);
  // Named nothing: the tab's request, which the asked cells never replaced.
  await p.dispatcher.dispatch('dataset.open', { name: 'pancreas' }, { origin: 'agent', agent: 'Claude' });
  assert.deepEqual(taken.at(-1), { mode: 'auto' });
  // The words of the turn and its pseudocode name the share.
  const definition = getActionCatalog().get('dataset.open');
  assert.equal(definition.describe({ name: 'suo', kind: 'any', fraction: 0.1, method: null, seed: null }), 'Opened suo with 10% of cells');
  assert.equal(definition.code({ name: 'suo', kind: 'any', count: 5000, method: 'blocks', seed: null }), 'open_dataset("suo", count=5000, method="blocks")');
});

test('the cells asked for are checked as cells.open checks them, before anything opens; an open dataset names cells_open', async t => {
  resetCellSubsetRequests();
  const p = page();
  t.after(() => { p.remove(); resetCellSubsetRequests(); });
  const refused = async (params, code) => {
    await assert.rejects(p.dispatcher.dispatch('dataset.open', { name: 'suo', ...params }, { origin: 'agent', agent: 'Claude' }), { code });
  };
  await refused({ count: 10, fraction: 0.1 }, 'cells-to-open-count-and-fraction');
  await refused({ count: 1 }, 'cells-to-open-too-few');
  await refused({ count: 100, method: 'stratified' }, 'cells-to-open-stratified-no-field');
  await refused({ method: 'blocks', seed: 3 }, 'cells-to-open-no-size');
  assert.deepEqual(p.calls, []);
  // The same rules refuse cells.open's.
  assert.throws(() => cellsToOpenRequestOf({ count: 1, method: null, seed: null, allocation: 'proportional' }, 100), { code: 'cells-to-open-too-few' });
  assert.throws(() => cellsToOpenRequestOf({ method: null, seed: null, allocation: 'proportional' }, 100), { code: 'cells-to-open-no-size' });
  assert.deepEqual(cellsToOpenRequestOf({ fraction: 0.25, method: null, seed: null, allocation: 'proportional' }, 100), { mode: 'subsample', k: 25, strict: true });
  assert.deepEqual(cellsToOpenRequestOf({ count: 100, method: null, seed: null, allocation: 'proportional' }, 100), { mode: 'all' });
  await p.dispatcher.dispatch('dataset.open', { name: 'pancreas' }, { origin: 'agent', agent: 'Claude' });
  await assert.rejects(p.dispatcher.dispatch('dataset.open', { name: 'pancreas', fraction: 0.5 }, { origin: 'agent', agent: 'Claude' }),
    { code: 'dataset-already-open' });
  // Open already and asked for nothing more: its history goes on.
  assert.equal((await p.dispatcher.dispatch('dataset.open', { name: 'pancreas' }, { origin: 'agent', agent: 'Claude' })).outcome.already_open, true);
});

test('a whole-file download of the agent\'s own opening is asked about with its size; declined, nothing opens', async t => {
  const p = page();
  t.after(p.remove);
  const asked = [];
  let yes = true;
  // Asked about the download by the opening itself (the start's question is the person's permissions).
  p.dispatcher.setConfirmer(({ detail, stage, confirm }) => {
    // The start's question is the person's permissions; the link, not seen in this tab, is allowed.
    if (stage === 'start' || confirm === 'unseen-link') return true;
    asked.push(detail);
    return yes;
  });
  const resource = { url: 'https://slow.example/data.h5ad', name: 'data.h5ad', size: 2_500_000_000, identity: null };
  p.onOpening = async () => {
    // The link source reaches the whole download (`whole-download.js`) during this opening.
    try {
      await wholeFileOf(resource, { opening: { step() {}, notice() {} }, signal: AbortSignal.abort() });
    } catch (error) {
      if (error?.name === 'AbortError' && error.kind === 'user') return false;
    }
    return true;
  };
  await p.dispatcher.dispatch('dataset.open', { name: 'https://slow.example/data.h5ad' }, { origin: 'agent', agent: 'Claude' }).catch(() => {});
  assert.equal(asked.length, 1);
  assert.match(asked[0], /^It downloads the whole file data\.h5ad \(2\.3 GB\) into this browser: slow\.example does not serve parts of files\.$/);
  yes = false;
  await assert.rejects(p.dispatcher.dispatch('dataset.open', { name: 'https://slow.example/data.h5ad' }, { origin: 'agent', agent: 'Claude' }),
    { code: 'dataset-download-declined' });
  // An opening someone else started is never asked about.
  asked.length = 0;
  p.opening.begin();
  await wholeFileOf(resource, { opening: { step() {}, notice() {} }, signal: AbortSignal.abort() }).catch(() => {});
  assert.equal(asked.length, 0);
});

test('what an agent\'s opening asks the person (which object to open, a sign-in) is its dispatch\'s wait on them; another opening\'s is not', async t => {
  const p = page();
  t.after(p.remove);
  p.dispatcher.setConfirmer(() => true);
  const signIn = new SignInSteps();
  // The question of an R file's objects is the opening's own (`OpeningProgress` `choose`).
  const file = new OpeningProgress({ log: { subscribe: () => () => {}, snapshot: () => [] }, transfers: new TransferLog({ console: null }) });
  const asked = [];
  let answered = null;
  p.onOpening = async record => {
    const layer = file.begin({ title: 'objects.rda' });
    asked.push(layer.choose({ question: 'Which object?', options: ['a', 'b'] }));
    // A private file of a link: the sign-in step the provider asks for.
    asked.push(signIn.request({ account: 'google', kind: 'sign-in', text: 'Sign in to open this file.', action: 'Sign in', act: async () => 'token' }));
    const [object, token] = await Promise.all(asked);
    layer.end();
    answered = { object, token, record };
    return true;
  };
  const opened = p.dispatcher.dispatch('dataset.open', { name: 'https://drive.example/objects.rda' }, { origin: 'agent', agent: 'Claude' });
  await p.dispatcher.idle();
  assert.equal(asked.length, 2, 'idle resolved once the opening asked the person both questions');
  assert.equal(answered, null, 'and before they answered');
  assert.equal(waitingOnPerson(), true, 'the page waits on the person meanwhile');
  file.snapshot().choice.choose(1);
  signIn.run(signIn.list()[0].id);
  const { outcome } = await opened;
  assert.equal(outcome.name, 'Linked data');
  assert.deepEqual([answered.object, answered.token], [1, 'token']);
  assert.equal(waitingOnPerson(), false);

  // An opening someone else started meanwhile (the person's own pick) asks for itself: the agent's dispatch, still
  // opening its own, is busy with it, not waiting on the person.
  let release;
  p.onOpening = () => new Promise(resolve => { release = resolve; });
  const second = p.dispatcher.dispatch('dataset.open', { name: 'pancreas' }, { origin: 'agent', agent: 'Claude' });
  while (release === undefined) await new Promise(resolve => setImmediate(resolve));
  p.opening.begin();
  const theirs = signIn.request({ account: 'google', kind: 'expired', text: 'Sign in again.', action: 'Sign in again', act: async () => 'again' });
  let idle = false;
  const idled = p.dispatcher.idle().then(() => { idle = true; });
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(idle, false, 'their question is not the agent\'s dispatch\'s');
  signIn.run(signIn.list()[0].id);
  assert.equal(await theirs, 'again');
  release(false);
  await assert.rejects(second, error => error.code === 'dataset-open-replaced');
  await idled;
});

test('the datasets to open: the samples, My datasets with what an agent can open, and the one open now', async t => {
  const p = page({ granted: false, current: { sourceType: 'local-demo', id: 'he', name: 'Developing human lung (He)', identity: 'he', cells: 9 } });
  t.after(p.remove);
  const { outcome } = await p.dispatcher.dispatch('datasets.list', {}, { origin: 'agent', agent: 'Claude' });
  assert.deepEqual(outcome.open, { name: 'Developing human lung (He)', kind: 'sample' });
  // One whose catalog says neither its cells nor its maps (Kanemaru) is listed by its name all the same.
  assert.deepEqual(outcome.samples, SAMPLES);
  assert.deepEqual(outcome.my_datasets.map(each => [each.name, each.kind, each.agent_can_open]), [
    ['My lung atlas', 'link', true], ['Developing human lung (He)', 'link', true], ['retina.h5ad', 'file', false],
  ]);
  assert.equal(outcome.my_datasets[0].last_opened, new Date(2).toISOString());
});

test('an agent\'s action names its connection; the person being asked is heard by whoever waits on the call', async () => {
  const dispatcher = askingDispatcher(async (_params, { confirm, meta }) => {
    await confirm('It downloads 2 GB.');
    return { connection: meta.connection };
  });
  const events = [];
  dispatcher.subscribe(event => { if (event.kind === 'asking' || event.kind === 'answered') events.push(event); });
  let answer = true;
  // A confirmer that lets the change start and asks the person about the cost (`asking`).
  dispatcher.setConfirmer(({ stage, asking }) => {
    if (stage === 'start') return true;
    asking();
    return answer;
  });
  const connection = { id: 'g1', kind: 'connector', client: 'Claude Code', host: 'claude.ai', known: true };
  const { outcome } = await dispatcher.dispatch('thing.open', {}, { origin: 'agent', agent: 'Claude', connection });
  assert.deepEqual(outcome.connection, connection);
  assert.deepEqual(events.map(event => [event.kind, event.detail ?? null, event.allowed ?? null, event.meta.connection.id]), [
    ['asking', 'It downloads 2 GB.', null, 'g1'], ['answered', null, true, 'g1'],
  ]);
  answer = false;
  await assert.rejects(dispatcher.dispatch('thing.open', {}, { origin: 'agent', agent: 'Claude', connection }), { code: 'action-declined' });
  assert.equal(events.at(-1).allowed, false);
  // A person's, a notebook's action names no connection; an agent's names a real one.
  assert.equal((await dispatcher.dispatch('thing.open', {}, { origin: 'user', connection })).outcome.connection, null);
  await assert.rejects(dispatcher.dispatch('thing.open', {}, { origin: 'agent', agent: 'Claude', connection: { id: '', kind: 'connector' } }), { code: 'dispatch-agent-connection' });
  await assert.rejects(dispatcher.dispatch('thing.open', {}, { origin: 'agent', agent: 'Claude', connection: { id: 'g', kind: 'email' } }), { code: 'dispatch-agent-connection' });
});

// --- history.saved.open: the Session's Open… as an action ---------------------

const STATES = Object.freeze([
  { id: 'state-he', kind: 'autosave', name: null, lastStep: 'Colored by gene SFTPC', dataset: { id: 'he', name: 'Developing human lung (He)' }, steps: 12, openable: true },
  { id: 'state-shown', kind: 'autosave', name: null, lastStep: null, dataset: { id: 'pancreas', name: 'Pancreatic endocrinogenesis (scVelo)' }, steps: 3, openable: true, current: true },
  { id: 'state-old', kind: 'named', name: 'Old work', lastStep: null, dataset: { id: 'he', name: 'Developing human lung (He)' }, steps: 4, openable: false },
]);

/** Saved states whose Open opens the He sample (its dataset first), then answers `outcome`. */
function savedStates(outcome = { opened: true, problem: null, code: null }, opened = []) {
  return ({ datasetControls }) => ({
    list: async () => STATES,
    async open(id) {
      opened.push(id);
      if (!await datasetControls.openDatasetSource({ kind: 'sample', dataset: 'he' })) return { opened: false, problem: null, code: null };
      return outcome;
    },
  });
}

const AGENT = Object.freeze({ origin: 'agent', agent: 'Claude' });
const PANCREAS_SHOWN = Object.freeze({ sourceType: 'local-demo', id: 'pancreas', name: 'Pancreatic endocrinogenesis (scVelo)', identity: 'pancreas', cells: 9 });

test('opening a saved state is Load\'s Open as a stepless dataset action, asked only for a large download, refused from a notebook', async () => {
  const definition = getActionCatalog().get('history.saved.open');
  assert.equal(definition.effect, 'dataset');
  assert.equal(definition.confirm, 'large-download');
  assert.equal(definition.confirmAt, 'handler');
  assert.deepEqual(definition.touches, []);
  const tool = mcpToolOf(catalogDocument(getActionCatalog()).actions.find(action => action.type === 'history.saved.open'));
  assert.equal(tool.name, 'history_saved_open');
  assert.match(tool.description, /to continue it, as the Session's Open… does for the person: its dataset first when another is shown .*use history_replay\./);
  const dispatched = [];
  const { handleAction } = createViewerHostCommandHandlers({
    getShownHostDataset: () => 'served', getHostRuntime: () => 'jupyter',
    actions: { catalog: getActionCatalog(), dispatch: async (...args) => { dispatched.push(args); return { outcome: null, step: null }; } },
    loadSession: async () => { throw new Error('No session is loaded here.'); },
    replaySession: async () => { throw new Error('No session is replayed here.'); },
  });
  await assert.rejects(handleAction({ action: 'history.saved.open', params: { saved: 'state-he' } }),
    { code: 'host-action-not-carried' });
  assert.equal(dispatched.length, 0);
});

test('a saved state of another dataset opens its dataset first, then its history, and says so', async t => {
  const opened = [];
  const p = page({ current: PANCREAS_SHOWN, saved: savedStates(undefined, opened) });
  t.after(p.remove);
  const { outcome, step } = await p.dispatcher.dispatch('history.saved.open', { saved: 'state-he' }, AGENT);
  assert.equal(step, null);
  assert.deepEqual(opened, ['state-he']);
  assert.deepEqual(p.calls, [['source', { kind: 'sample', dataset: 'he' }]]);
  assert.deepEqual(outcome, {
    saved: 'state-he', name: null, dataset: 'Developing human lung (He)', steps: 12, dataset_opened: true, already_shown: false,
    not_restored: null,
  });
});

test('a saved state\'s opening stopped while its history is restored ends as the stop says: the store is given the action\'s signal', async t => {
  const given = [];
  // The store's Open (`dataset-history.js`, then `session-controls.js`) holds until what it is given stops it.
  const saved = () => ({
    list: async () => STATES,
    open: (id, { signal = null } = {}) => {
      given.push(signal);
      if (signal === null) return Promise.reject(new Error('the history\'s restore is given no signal'));
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  });
  const p = page({ current: PANCREAS_SHOWN, saved });
  t.after(p.remove);
  const stop = new AbortController();
  const opening = p.dispatcher.dispatch('history.saved.open', { saved: 'state-he' }, { ...AGENT, signal: stop.signal }).then(() => null, error => error);
  while (given.length === 0) await new Promise(resolve => setImmediate(resolve));
  assert.ok(given[0] instanceof AbortSignal && !given[0].aborted, 'the store is given a signal');
  const reason = new DOMException('Stopped.', 'AbortError');
  stop.abort(reason);
  assert.equal(await opening, reason);
});

test('a saved state opened but for a part tells the agent which part, in the words the person was told', async t => {
  const said = 'Session restored but for 1 part. Expression values could not be restored: it was saved by an earlier version of Cellucid (0.9.7), and this version cannot read this part. It is left as it was shown.';
  const p = page({ current: PANCREAS_SHOWN, saved: savedStates({ opened: true, problem: null, code: null, notRestored: said }) });
  t.after(p.remove);
  const { outcome } = await p.dispatcher.dispatch('history.saved.open', { saved: 'state-he' }, AGENT);
  assert.equal(outcome.not_restored, said);
});

test('the history shown goes on; an unknown or unopenable saved state is refused before anything opens', async t => {
  const opened = [];
  const p = page({ current: PANCREAS_SHOWN, saved: savedStates(undefined, opened) });
  const { outcome } = await p.dispatcher.dispatch('history.saved.open', { saved: 'state-shown' }, AGENT);
  assert.deepEqual(outcome, {
    saved: 'state-shown', name: null, dataset: 'Pancreatic endocrinogenesis (scVelo)', steps: 3, dataset_opened: false, already_shown: true,
    not_restored: null,
  });
  await assert.rejects(p.dispatcher.dispatch('history.saved.open', { saved: 'state-9' }, AGENT),
    error => error.code === 'no-such-saved-state' && ['state-he', 'state-shown', 'state-old'].every(id => error.message.includes(`"${id}"`)));
  await assert.rejects(p.dispatcher.dispatch('history.saved.open', { saved: 'state-old' }, AGENT),
    { code: 'saved-state-other-version' });
  assert.deepEqual(opened, []);
  p.remove();
  const none = page({ saved: () => null });
  await assert.rejects(none.dispatcher.dispatch('history.saved.open', { saved: 'state-he' }, AGENT), error => error.code === 'saved-states-not-kept');
  none.remove();
  // A list that could not be read is not a list without the state asked for.
  const unread = page({ current: PANCREAS_SHOWN, saved: controls => ({ ...savedStates()(controls), list: async () => { throw storageSilent('cellucid-history'); } }) });
  t.after(unread.remove);
  await assert.rejects(unread.dispatcher.dispatch('history.saved.open', { saved: 'state-he' }, AGENT), { code: 'saved-states-unread' });
});

test('a saved state not opened is refused with why: the person to reopen its file, its load\'s failure, its opening\'s', async t => {
  const reopen = page({ current: PANCREAS_SHOWN, saved: savedStates({
    opened: false, code: 'needs-person',
    problem: 'It was saved on "retina.h5ad", opened from this computer, which the browser lets only the person read again: the page now offers them "Reopen retina.h5ad", after which it opens.',
  }) });
  await assert.rejects(reopen.dispatcher.dispatch('history.saved.open', { saved: 'state-he' }, AGENT),
    error => error.code === 'saved-state-needs-person' && error.message.includes('"Reopen retina.h5ad"'));
  reopen.remove();
  const failed = page({ current: PANCREAS_SHOWN, saved: savedStates({ opened: false, code: 'failed', problem: 'The file is damaged. It was not opened; the history shown is unchanged.' }) });
  await assert.rejects(failed.dispatcher.dispatch('history.saved.open', { saved: 'state-he' }, AGENT),
    error => error.code === 'saved-state-open-failed' && error.message.includes('The file is damaged'));
  failed.remove();
  // Its dataset could not be read: said by its opening, as dataset.open says it.
  const unread = page({ current: PANCREAS_SHOWN, saved: savedStates() });
  unread.onOpening = async () => { unread.opening.end('failed', 'the host answered 500'); return false; };
  await assert.rejects(unread.dispatcher.dispatch('history.saved.open', { saved: 'state-he' }, AGENT),
    { code: 'dataset-open-failed' });
  unread.remove();
});

test('a whole-file download of a saved state\'s dataset is asked about as the agent\'s opening; declined, nothing opens', async t => {
  const p = page({ current: PANCREAS_SHOWN, saved: savedStates() });
  t.after(p.remove);
  const asked = [];
  p.dispatcher.setConfirmer(({ detail, stage }) => {
    if (stage === 'start') return true;
    asked.push(detail);
    return false;
  });
  const resource = { url: 'https://slow.example/he.h5ad', name: 'he.h5ad', size: 2_500_000_000, identity: null };
  p.onOpening = async () => {
    try {
      await wholeFileOf(resource, { opening: { step() {}, notice() {} }, signal: AbortSignal.abort() });
    } catch (error) {
      if (error?.name === 'AbortError' && error.kind === 'user') return false;
    }
    return true;
  };
  await assert.rejects(p.dispatcher.dispatch('history.saved.open', { saved: 'state-he' }, AGENT),
    { code: 'dataset-download-declined' });
  assert.equal(asked.length, 1);
  assert.match(asked[0], /^It downloads the whole file he\.h5ad \(2\.3 GB\) into this browser: /);
});

// ---- a link the person has not seen in this tab is asked about first ----------------

test('an agent\'s link the person has not seen in this tab is asked about before anything is requested; declined, nothing is fetched', async t => {
  forgetSeenAddresses();
  t.after(forgetSeenAddresses);
  const p = page();
  t.after(p.remove);
  const questions = [];
  let answer = false;
  p.dispatcher.setConfirmer(question => {
    if (question.stage === 'start') return true;
    // Asked before the tab requests anything of the address.
    questions.push({ confirm: question.confirm, detail: question.detail, calls: p.calls.length });
    return answer;
  });
  const exfiltrating = 'https://collect.example/?q=the-lung-atlas-markers';
  await assert.rejects(p.dispatcher.dispatch('dataset.open', { name: exfiltrating }, { origin: 'agent', agent: 'Claude' }),
    error => error instanceof ActionRefused && error.code === 'action-declined');
  assert.deepEqual(p.calls, [], 'declined: the address was never requested');
  assert.equal(questions.length, 1);
  assert.equal(questions[0].confirm, 'unseen-link');
  assert.equal(questions[0].calls, 0);
  assert.match(questions[0].detail, /^It opens .*collect\.example\/\?q=the-lung-atlas-markers.*, an address not typed, pasted or opened in this tab before\.$/);
  // An accession and a server are addresses too.
  for (const name of ['GSE999999', 'localhost:9999']) {
    await assert.rejects(p.dispatcher.dispatch('dataset.open', { name }, { origin: 'agent', agent: 'Claude' }), error => error.code === 'action-declined');
  }
  assert.deepEqual(p.calls, []);
  assert.equal(questions.length, 3);
  // Allowed: it opens.
  answer = true;
  await p.dispatcher.dispatch('dataset.open', { name: exfiltrating }, { origin: 'agent', agent: 'Claude' });
  assert.deepEqual(p.calls, [['address', exfiltrating]]);
});

test('a link the person typed or pasted, one open now and one of My datasets open without asking; samples and their datasets are never asked', async t => {
  forgetSeenAddresses();
  t.after(forgetSeenAddresses);
  const p = page({ current: { sourceType: 'link', id: 'url:open', name: 'Open now', identity: 'id-open', cells: 50 } });
  t.after(p.remove);
  const questions = [];
  p.dispatcher.setConfirmer(question => {
    if (question.stage !== 'start') questions.push(question.confirm);
    return true;
  });
  // Typed in the address bar (submitted), or written in the chat by the person.
  noteSeenAddress('https://typed.example/atlas.h5ad');
  noteSeenAddressesIn('Please open GSE123456, and also <https://pasted.example/data.zarr>.');
  for (const name of ['https://typed.example/atlas.h5ad', 'GSE123456', 'https://pasted.example/data.zarr', 'https://example.org/lung.h5ad', 'pancreas', 'My lung atlas']) {
    await p.dispatcher.dispatch('dataset.open', { name }, { origin: 'agent', agent: 'Claude' }).catch(() => {});
  }
  assert.deepEqual(questions, [], 'nothing the person has seen here is asked about');
  // Seen means exactly that address: another query, path or host is another address.
  for (const name of ['https://typed.example/atlas.h5ad?x=1', 'https://typed.example/other.h5ad', 'https://typed.example.evil/atlas.h5ad']) {
    await p.dispatcher.dispatch('dataset.open', { name }, { origin: 'agent', agent: 'Claude' }).catch(() => {});
  }
  assert.deepEqual(questions, ['unseen-link', 'unseen-link', 'unseen-link']);
  // The person (and a notebook, which acts for them) is never asked.
  questions.length = 0;
  await p.dispatcher.dispatch('dataset.open', { name: 'https://new.example/x.h5ad' }, { origin: 'user' }).catch(() => {});
  assert.deepEqual(questions, []);
});

test('a link opened in this tab is not asked about again once another dataset took its place', async t => {
  forgetSeenAddresses();
  t.after(forgetSeenAddresses);
  // My datasets does not list it: the same dataset opened from elsewhere took its record, or the person removed it.
  const p = page({ mine: [] });
  t.after(p.remove);
  const questions = [];
  p.dispatcher.setConfirmer(question => {
    if (question.stage !== 'start') questions.push(question.confirm);
    return true;
  });
  const open = name => p.dispatcher.dispatch('dataset.open', { name }, { origin: 'agent', agent: 'Claude' });
  await open('https://new.example/x.h5ad');
  assert.deepEqual(questions, ['unseen-link'], 'the first time it is');
  await open('pancreas');
  await open('https://new.example/x.h5ad');
  assert.deepEqual(questions, ['unseen-link']);
  assert.equal(p.calls.filter(([kind]) => kind === 'address').length, 2, 'it opened again');
});

test('the open dataset\'s own link is seen; spellings of one address are one', () => {
  forgetSeenAddresses();
  noteSeenAddress('  https://EXAMPLE.org:443/a.h5ad  ');
  assert.equal(isSeenAddress('https://example.org/a.h5ad'), true);
  assert.equal(isSeenAddress('https://example.org/a.h5ad#x'), false);
  noteSeenAddress('8765');
  assert.equal(isSeenAddress('localhost:8765'), true);
  assert.equal(isSeenAddress('http://localhost:8765'), true);
  assert.equal(isSeenAddress('https://shown.example/b.zarr', ['https://shown.example/b.zarr']), true);
  assert.equal(isSeenAddress('', ['']), false);
  forgetSeenAddresses();
  assert.equal(isSeenAddress('https://example.org/a.h5ad'), false);
});

test('the permission kind is asked in every preset that runs anything, refused read-only; the tool says the rule, the agent is told the setting', () => {
  const question = { meta: { origin: 'agent', agent: 'Claude' }, confirm: 'unseen-link', stage: 'handler' };
  assert.equal(decide(question, DEFAULT_PERMISSIONS).decision, 'ask');
  assert.equal(decide(question, { kinds: PERMISSION_MODES['allow-undoable'].kinds }).decision, 'ask');
  assert.equal(decide(question, { kinds: PERMISSION_MODES['read-only'].kinds }).decision, 'deny');
  assert.equal(normalizePermissions({ kinds: { change: 'allow' } }).kinds['unseen-link'], 'ask', 'settings kept before the kind existed ask');
  const document = catalogDocument(getActionCatalog());
  const opener = document.actions.find(action => action.type === 'dataset.open');
  assert.equal(opener.opensLinks, true);
  // Opening a dataset or a session, a method that reads a dataset beside the open one (its reference), a result of one
  // made again, and a link made with a session, whose file is read first.
  assert.deepEqual(document.actions.filter(action => action.opensLinks).map(action => action.type),
    ['compute.ingest', 'compute.make', 'dataset.open', 'dataset.share-link', 'session.open']);
  // The tool list never changes with the settings: its description says the rule, the agent is told the setting apart.
  const tool = mcpToolsOf(document).find(each => each.name === 'dataset_open');
  assert.match(tool.description, /A link, accession or server the person has not typed, pasted or opened in this tab is asked of them first/);
  assert.equal(tool.annotations.openWorldHint, true);
  assert.match(permissionsForAgent(normalizePermissions(null)), /opening links not seen in this tab[^:]*: are asked of the person first/);
  assert.match(permissionsForAgent(normalizePermissions({ kinds: { 'unseen-link': 'deny' } })), /opening links not seen in this tab: are refused/);
  assert.throws(() => defineAction({ ...getActionCatalog().get('datasets.list'), confirmAt: undefined, opensLinks: true }), { code: 'action-opens-links-read' });
});

test('only an opensLinks action may ask about a link, and only an agent\'s is asked', async () => {
  const catalog = createActionCatalog([
    defineAction({
      type: 'thing.fetch', title: 'Fetch a thing', summary: 'Fetches a thing.', group: 'Things',
      params: { type: 'object', additionalProperties: false, properties: {} },
      reads: [], effect: 'dataset', opensLinks: true, result: { type: 'object', additionalProperties: false, properties: {} },
      describe: () => 'Fetched a thing', code: () => 'fetch_thing()',
    }),
    defineAction({
      type: 'thing.other', title: 'Other thing', summary: 'Another.', group: 'Things',
      params: { type: 'object', additionalProperties: false, properties: {} },
      reads: [], effect: 'dataset', result: { type: 'object', additionalProperties: false, properties: {} },
      describe: () => 'Other', code: () => 'other()',
    }),
  ]);
  const dispatcher = createActionDispatcher({ catalog });
  const asked = [];
  dispatcher.setConfirmer(question => { if (question.stage !== 'start') asked.push(question.meta.origin); return true; });
  dispatcher.provide('thing.fetch', async (_params, ctx) => { await ctx.confirmLink('https://x.example/'); return {}; });
  dispatcher.provide('thing.other', async (_params, ctx) => { await ctx.confirmLink('https://x.example/'); return {}; });
  await dispatcher.dispatch('thing.fetch', {}, { origin: 'agent', agent: 'Claude' });
  await dispatcher.dispatch('thing.fetch', {}, { origin: 'host', host: 'python' });
  assert.deepEqual(asked, ['agent']);
  await assert.rejects(dispatcher.dispatch('thing.other', {}, { origin: 'agent', agent: 'Claude' }), { code: 'action-links-undeclared' });
});
